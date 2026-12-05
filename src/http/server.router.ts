import { makeFx } from "../fx/fx.make.ts"
import { err } from "../fx/fx.ts"
import type { Fx } from "../fx/fx.types.ts"
import { SchemaError } from "../schema/schema.error.ts"
import { span } from "../trace/trace.ts"
import { InvalidRequest, MethodNotAllowed, RouteNotFound } from "./server.failures.ts"
import { Request } from "./server.request.ts"
import type { Key } from "./server.request.ts"
import type { Contract, Entry, ErrorOf, Flat, RequirementsOf, Route } from "./server.route.ts"
import { flatten, names } from "./server.route.ts"
import { parse } from "./trace-context.ts"

type Placed = { readonly route: Route | Contract; readonly names: ReadonlyArray<string> }

type Node = {
  readonly fixed: Map<string, Node>
  param: Node | undefined
  readonly routes: Map<string, Placed>
}

type Match =
  | { readonly _tag: "Found"; readonly placed: Placed; readonly values: ReadonlyArray<string> }
  | { readonly _tag: "MethodNotAllowed"; readonly allowed: ReadonlyArray<string> }
  | { readonly _tag: "RouteNotFound" }

const node = (): Node => ({ fixed: new Map(), param: undefined, routes: new Map() })

/** `"/"` has no segments; a trailing slash leaves an empty last segment. */
const split = (path: string): ReadonlyArray<string> => (path === "/" ? [] : path.slice(1).split("/"))

/**
 * Static first, then the param branch, backtracking when the static branch
 * has no node that `accepts` deeper down.
 */
function walk(
  current: Node,
  parts: ReadonlyArray<string>,
  index: number,
  values: string[],
  accepts: (node: Node) => boolean,
): Node | undefined {
  if (index === parts.length) return accepts(current) ? current : undefined
  const part = parts[index] ?? ""
  const fixed = current.fixed.get(part)
  const found = fixed === undefined ? undefined : walk(fixed, parts, index + 1, values, accepts)
  if (found !== undefined) return found
  if (current.param === undefined || part === "") return undefined
  values.push(part)
  const deeper = walk(current.param, parts, index + 1, values, accepts)
  if (deeper === undefined) values.pop()
  return deeper
}

function place(root: Node, segments: ReadonlyArray<string>, placed: Placed): void {
  let current = root
  for (const part of segments) {
    if (part.startsWith(":")) {
      current.param ??= node()
      current = current.param
    } else {
      let next = current.fixed.get(part)
      if (next === undefined) {
        next = node()
        current.fixed.set(part, next)
      }
      current = next
    }
  }
  if (current.routes.has(placed.route.method))
    throw new TypeError(`Route is declared twice: ${placed.route.method} ${placed.route.path}`)
  current.routes.set(placed.route.method, placed)
}

/** Static segments win over params at every depth, whatever the declaration order. */
function tree(routes: ReadonlyArray<Route | Contract>): (method: string, path: string) => Match {
  const root = node()
  for (const route of routes) {
    const placed: Placed = { route, names: names(route.path) }
    const segments = split(route.path)
    place(root, segments, placed)
    if (route._tag === "Route" && route.slash) place(root, [...segments, ""], placed)
  }
  return (method, path) => {
    const parts = split(path)
    const lookup = method === "HEAD" ? "GET" : method
    // A static segment that only has other methods must not hide a param route that has this one.
    const values: string[] = []
    const found = walk(root, parts, 0, values, (candidate) => candidate.routes.has(lookup))
    const entry = found?.routes.get(lookup)
    if (entry !== undefined) return { _tag: "Found", placed: entry, values }
    const other = walk(root, parts, 0, [], (candidate) => candidate.routes.size > 0)
    if (other === undefined) return { _tag: "RouteNotFound" }
    const allowed = [...other.routes.keys()]
    if (other.routes.has("GET")) allowed.push("HEAD")
    return { _tag: "MethodNotAllowed", allowed }
  }
}

/** The template each request matched, for the access log. */
export const templates = new WeakMap<globalThis.Request, string>()

type Tagged = { readonly _tag: string }
type TagOf<E> = E extends Tagged ? E["_tag"] : never
type Remaining<T> =
  T extends Contract<infer E, unknown, infer L, string> ? Exclude<E, { readonly _tag: L }> : ErrorOf<T>
type Unraised<T> =
  T extends Contract<infer E, unknown, infer L, infer P>
    ? string extends L
      ? never
      : [Exclude<L, TagOf<E>>] extends [never]
        ? never
        : `Contract ${P} lists errors no handler or middleware raises: ${Exclude<L, TagOf<E>>}`
    : never
type Listed<Routes> = [Unraised<Flat<Routes>>] extends [never]
  ? unknown
  : { readonly [K in Unraised<Flat<Routes>>]: never }

export type RouterError<Routes> = Remaining<Flat<Routes>> | RouteNotFound | MethodNotAllowed | InvalidRequest
export type RouterRequirements<Routes> = RequirementsOf<Flat<Routes>> | Key

function decodeParams(placed: Placed, values: ReadonlyArray<string>): Record<string, string> | InvalidRequest {
  const params: Record<string, string> = {}
  for (const [index, name] of placed.names.entries()) {
    try {
      params[name] = decodeURIComponent(values[index] ?? "")
    } catch {
      return new InvalidRequest({
        part: "params",
        cause: new SchemaError({ issues: [{ _tag: "Custom", path: [name], name: "percentEncoding" }] }),
      })
    }
  }
  return params
}

/**
 * Compile routes, and arrays of routes, into an app. A static segment beats a
 * param segment in either declaration order, `HEAD` runs the `GET` route
 * without its body, and two routes with one method and template throw here.
 * Each matched request runs in a server span named `{method} {template}` that
 * continues an incoming `traceparent`.
 */
export function router<const Routes extends ReadonlyArray<Entry>>(
  routes: Routes & Listed<Routes>,
): Fx<Response, RouterError<Routes>, RouterRequirements<Routes>> {
  const find = tree(flatten(routes))
  return makeFx<Response, unknown, unknown>(function* () {
    const request = yield* Request
    const url = new URL(request.url)
    const match = find(request.method, url.pathname)
    if (match._tag === "RouteNotFound")
      return yield* err(new RouteNotFound({ method: request.method, path: url.pathname }))
    if (match._tag === "MethodNotAllowed")
      return yield* err(new MethodNotAllowed({ method: request.method, path: url.pathname, allowed: match.allowed }))
    const { route } = match.placed
    templates.set(request, route.path)
    const parent = parse(request.headers.get("traceparent"))
    const served = span(`${request.method} ${route.path}`, {
      kind: "server",
      ...(parent === undefined ? {} : { parent }),
      attributes: { "http.request.method": request.method, "http.route": route.path, "url.path": url.pathname },
    })(
      makeFx<Response, unknown, unknown>(function* () {
        const params = decodeParams(match.placed, match.values)
        if (params instanceof InvalidRequest) return yield* err(params)
        const run = route.run(params)
        return yield* route._tag === "Contract" ? route.answer(run) : run
      }),
    )
    const response = yield* served
    if (request.method !== "HEAD") return response
    return new Response(null, { status: response.status, statusText: response.statusText, headers: response.headers })
    // oxlint-disable-next-line no-unsafe-type-assertion -- the route types above carry each route's channels.
  }) as Fx<Response, RouterError<Routes>, RouterRequirements<Routes>>
}
