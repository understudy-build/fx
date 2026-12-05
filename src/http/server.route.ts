import type { Fx } from "../fx/fx.types.ts"

export type Method = "GET" | "POST" | "PUT" | "PATCH" | "DELETE"

/** Param names in a path template: `"/teams/:teamId"` has `"teamId"`. */
export type Names<Path extends string> = Path extends `${string}:${infer Name}/${infer Rest}`
  ? Name | Names<`/${Rest}`>
  : Path extends `${string}:${infer Name}`
    ? Name
    : never
/** What a handler receives for a template: each param, still undecoded. */
export type Params<Path extends string> = { readonly [K in Names<Path>]: string }

type Run = (params: Readonly<Record<string, string>>) => Fx<Response, unknown, unknown>

/** A route built with `Server.get`, `post`, `put`, `patch` or `delete`. */
export type Route<E = unknown, R = unknown> = {
  readonly _tag: "Route"
  readonly method: Method
  readonly path: string
  /** A prefixed `"/"` route also answers its prefix with a trailing slash. */
  readonly slash: boolean
  readonly run: Run
  readonly "~types"?: { readonly error: E; readonly requirements: R }
}

/**
 * A route built from an endpoint contract. Middleware wraps `run`; `answer`
 * stays outermost, so listed errors raised by middleware also encode through
 * the contract.
 */
export type Contract<E = unknown, R = unknown, Listed extends string = string, Id extends string = string> = {
  readonly _tag: "Contract"
  readonly method: Method
  readonly path: string
  readonly run: Run
  readonly answer: (fx: Fx<Response, unknown, unknown>) => Fx<Response, unknown, unknown>
  readonly "~types"?: {
    readonly error: E
    readonly requirements: R
    readonly listed: Listed
    /** `"{method} {path}"`, so the router's checks can name the endpoint. */
    readonly id: Id
  }
}

export type Entry = Route<unknown, unknown> | Contract<unknown, unknown, string, string> | ReadonlyArray<Entry>

/** Every route in a nested list of entries, three lists deep. */
export type Flat<T> =
  T extends ReadonlyArray<infer A>
    ? A extends ReadonlyArray<infer B>
      ? B extends ReadonlyArray<infer C>
        ? Exclude<C, ReadonlyArray<unknown>>
        : B
      : A
    : T
export type ErrorOf<T> = T extends { readonly "~types"?: { readonly error: infer E } } ? E : never
export type RequirementsOf<T> = T extends { readonly "~types"?: { readonly requirements: infer R } } ? R : never

const segment = /^:[A-Za-z_$][\w$]*$/u

/** Templates start with `/`, have no empty segments, and name each param once. */
export function names(path: string): ReadonlyArray<string> {
  if (path !== "/" && !/^(\/[^/]+)+$/u.test(path)) throw new TypeError(`Route path is not a template: ${path}`)
  const found = path
    .split("/")
    .filter((part) => part.startsWith(":"))
    .map((part) => {
      if (!segment.test(part)) throw new TypeError(`Route path has an invalid param: ${part}`)
      return part.slice(1)
    })
  if (new Set(found).size !== found.length) throw new TypeError(`Route path repeats a param: ${path}`)
  return found
}

function verb(method: Method) {
  return <const Path extends string, E, R>(
    path: Path,
    handler: (params: Params<Path>) => Fx<Response, E, R>,
  ): Route<E, R> => {
    names(path)
    // oxlint-disable-next-line no-unsafe-type-assertion -- the router passes exactly the template's params.
    return { _tag: "Route", method, path, slash: false, run: handler as unknown as Run }
  }
}

/**
 * Route values. The handler receives the template's params, still undecoded,
 * and returns a Web `Response`.
 *
 * @example
 * ```ts
 * const getFolder = Server.get("/:folderId", (params) => Fx.gen(function* () {
 *   const { folderId } = yield* Server.params(FolderParams, params)
 *   return Server.json(yield* readFolder(folderId), { schema: Folder })
 * }))
 * ```
 */
export const get = verb("GET")
export const post = verb("POST")
export const put = verb("PUT")
export const patch = verb("PATCH")
const delete_ = verb("DELETE")
export { delete_ as delete }

type Static<Prefix extends string> = Prefix extends `${string}:${string}`
  ? { readonly "Server.prefix needs a static prefix": never }
  : unknown

function isList(entry: Entry): entry is ReadonlyArray<Entry> {
  return Array.isArray(entry)
}

export function flatten(entries: ReadonlyArray<Entry>): ReadonlyArray<Route | Contract> {
  return entries.flatMap((entry): ReadonlyArray<Route | Contract> =>
    // oxlint-disable-next-line no-unsafe-type-assertion -- an entry that is not a list is one route.
    isList(entry) ? flatten(entry) : [entry as Route | Contract],
  )
}

type Plain = Route<unknown, unknown> | ReadonlyArray<Plain>
/**
 * One route's channel after middleware: what it had and the middleware kept,
 * plus what the middleware adds that no route in the list had.
 */
type Narrow<Own, All, After> = Extract<Own, After> | Exclude<After, All>
type Channels = { readonly error: unknown; readonly requirements: unknown }
/** A route list after middleware: each route keeps its kind, listed errors and id. */
type Wrapped<T, All extends Channels, E, R> =
  T extends Contract<infer Own, infer Needs, infer L, infer I>
    ? Contract<Narrow<Own, All["error"], E>, Narrow<Needs, All["requirements"], R>, L, I>
    : T extends Route<infer Own, infer Needs>
      ? Route<Narrow<Own, All["error"], E>, Narrow<Needs, All["requirements"], R>>
      : never

/**
 * Serve routes under a static prefix. A `"/"` route answers the prefix with
 * and without a trailing slash. Contract routes are refused: the contract owns
 * their full path, which `Api.call` sends requests to.
 */
export function prefix<const Prefix extends string, const Routes extends ReadonlyArray<Plain>>(
  path: Prefix & Static<Prefix>,
  routes: Routes,
): ReadonlyArray<Flat<Routes>> {
  if (path !== "/" && !/^(\/[^/:]+)+$/u.test(path)) throw new TypeError(`Route prefix is not static: ${path}`)
  const moved = flatten(routes).map((route): Route => {
    if (route._tag !== "Route")
      throw new TypeError(`Server.prefix cannot move a contract route: ${route.method} ${route.path}`)
    const joined = route.path === "/" ? path : path === "/" ? route.path : `${path}${route.path}`
    return { ...route, path: joined, slash: route.slash || (route.path === "/" && path !== "/") }
  })
  // oxlint-disable-next-line no-unsafe-type-assertion -- moving a route keeps its channels.
  return moved as unknown as ReadonlyArray<Flat<Routes>>
}

/**
 * Wrap each route's handler, such as with `Provide.layers(...)` for request
 * services. Each route keeps its own errors and services, minus what the
 * middleware handles or provides, plus what it adds. On a contract route the
 * middleware runs inside the contract's encoding, so a listed error it raises
 * still encodes through the contract.
 */
export function use<const Routes extends ReadonlyArray<Entry>, E, R>(
  middleware: (app: Fx<Response, ErrorOf<Flat<Routes>>, RequirementsOf<Flat<Routes>>>) => Fx<Response, E, R>,
  routes: Routes,
): ReadonlyArray<
  Wrapped<
    Flat<Routes>,
    { readonly error: ErrorOf<Flat<Routes>>; readonly requirements: RequirementsOf<Flat<Routes>> },
    E,
    R
  >
>
export function use(
  middleware: (app: Fx<Response, unknown, unknown>) => Fx<Response, unknown, unknown>,
  routes: ReadonlyArray<Entry>,
): ReadonlyArray<Route | Contract> {
  return flatten(routes).map((route) => {
    const run: Run = (params) => middleware(route.run(params))
    return { ...route, run }
  })
}
