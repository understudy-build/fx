import type { Any, Encoded, Type } from "../schema/schema.types.ts"
import type { Method, Names, Params } from "./server.route.ts"
import { names } from "./server.route.ts"

/** How one listed error crosses the wire: its status and the schema of its body. */
export type Failure = { readonly status: number; readonly schema: Any }

/** What an endpoint declares. Every part is a `Schema`; requests decode from its wire side. */
export type Spec = {
  readonly params?: Any
  readonly query?: Any
  readonly headers?: Any
  readonly body?: Any
  /** The 2xx body. Without it the endpoint answers 204. */
  readonly success?: Any
  /** The success status. Defaults to 200, or 204 without `success`. */
  readonly status?: number
  /** Domain errors by tag, each with its status and body schema. */
  readonly errors?: Readonly<Record<string, Failure>>
  /** OpenAPI operation ID. */
  readonly operationId?: string
}

/** A contract the server implements and the client calls. */
export type Endpoint<M extends Method = Method, P extends string = string, S extends Spec = Spec> = {
  readonly _tag: "Endpoint"
  readonly method: M
  readonly path: P
  readonly spec: S
}

type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false
type Check<Condition extends boolean, Message extends string> = [Condition] extends [true]
  ? unknown
  : { readonly [K in Message]: never }
type ParamKeys<S> = S extends { readonly params: infer X extends Any } ? keyof Encoded<X> : never
type ParamsFit<P extends string, S> = S extends { readonly params: Any }
  ? Check<
      Same<Names<P>, ParamKeys<S>>,
      `Params schema keys must match the path template: ${Extract<Names<P> | ParamKeys<S>, string>}`
    >
  : unknown
type Mislabeled<S> = S extends { readonly errors: infer F extends Readonly<Record<string, Failure>> }
  ? { [K in keyof F & string]: Type<F[K]["schema"]> extends { readonly _tag: K } ? never : K }[keyof F & string]
  : never
type ErrorsFit<S> = Check<
  [Mislabeled<S>] extends [never] ? true : false,
  `Each error schema must decode to its own tag: ${Mislabeled<S>}`
>

type Bodiless<S> = S & { readonly body?: never }

/** Tags the contract lists. */
export type Listed<S> = S extends { readonly errors: infer F } ? keyof F & string : never
/** The errors the contract lists, as their schemas decode them. */
export type ListedErrors<S> = S extends { readonly errors: infer F extends Readonly<Record<string, Failure>> }
  ? { [K in keyof F]: Type<F[K]["schema"]> }[keyof F]
  : never
/** What the handler returns and the client receives. */
export type Success<S> = S extends { readonly success: infer X extends Any } ? Type<X> : void

type Raw = Readonly<Record<string, string | ReadonlyArray<string>>>
type Decoded<S, K extends PropertyKey, Fallback> = S extends { readonly [Key in K]: infer X extends Any }
  ? Type<X>
  : Fallback
/** What the handler receives: each declared part decoded, the rest raw. */
export type Parts<P extends string, S> = {
  readonly params: Decoded<S, "params", Params<P>>
  readonly query: Decoded<S, "query", Raw>
  readonly headers: Decoded<S, "headers", Raw>
  readonly body: Decoded<S, "body", undefined>
}

function endpoint<M extends Method>(method: M) {
  return <const P extends string, const S extends Spec>(path: P, spec: S): Endpoint<M, P, S> => {
    names(path)
    for (const [tag, failure] of Object.entries(spec.errors ?? {}))
      if (!Number.isInteger(failure.status) || failure.status < 400 || failure.status > 599)
        throw new TypeError(`Error ${tag} needs a 4xx or 5xx status`)
    const status = spec.status ?? (spec.success === undefined ? 204 : 200)
    if (!Number.isInteger(status) || status < 200 || status > 299)
      throw new TypeError(`Endpoint ${method} ${path} needs a 2xx status`)
    if (spec.success !== undefined && (status === 204 || status === 205))
      throw new TypeError(`Endpoint ${method} ${path} answers ${status}, which carries no body: drop success`)
    return { _tag: "Endpoint", method, path, spec }
  }
}

const reading = endpoint
type Reading<M extends Method> = <const P extends string, const S extends Spec>(
  path: P,
  spec: Bodiless<S> & ParamsFit<P, S> & ErrorsFit<S>,
) => Endpoint<M, P, S>
type Writing<M extends Method> = <const P extends string, const S extends Spec>(
  path: P,
  spec: S & ParamsFit<P, S> & ErrorsFit<S>,
) => Endpoint<M, P, S>

/**
 * Declare an endpoint. The contract module is shared: the server implements
 * it with `Api.implement`, the client calls it with `Api.call`, and
 * `Api.openapi` documents it. Its path is complete, because the client sends
 * requests to it.
 *
 * @example
 * ```ts
 * export const getFolder = Api.get("/api/v1/folders/:folderId", {
 *   params: FolderParams,
 *   success: Folder,
 *   errors: { FolderNotFound: { status: 404, schema: Schema.error(FolderNotFound, { folderId: FolderId }) } },
 * })
 * ```
 */
export const get: Reading<"GET"> = reading("GET")
const delete_: Reading<"DELETE"> = reading("DELETE")
export { delete_ as delete }
export const post: Writing<"POST"> = endpoint("POST")
export const put: Writing<"PUT"> = endpoint("PUT")
export const patch: Writing<"PATCH"> = endpoint("PATCH")

/** The success status an endpoint answers with. */
export const statusOf = (spec: Spec): number => spec.status ?? (spec.success === undefined ? 204 : 200)
