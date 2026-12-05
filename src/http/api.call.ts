import { makeFx } from "../fx/fx.make.ts"
import { err } from "../fx/fx.ts"
import type { Fx } from "../fx/fx.types.ts"
import { decode, encode } from "../schema/schema.ts"
import type { Any, Type } from "../schema/schema.types.ts"
import type { Endpoint, ListedErrors, Spec, Success } from "./api.endpoint.ts"
import { DecodeError, StatusError, TransportError } from "./client.errors.ts"
import { body as read, described } from "./client.internal.ts"
import { execute } from "./client.ts"
import type { Key } from "./client.ts"
import type { Method, Names, Params } from "./server.route.ts"
import { names } from "./server.route.ts"

type Part<S, K extends PropertyKey> = S extends { readonly [Key in K]: infer X extends Any }
  ? { readonly [Key in K]: Type<X> }
  : unknown
type PathPart<P extends string, S> = S extends { readonly params: infer X extends Any }
  ? { readonly params: Type<X> }
  : [Names<P>] extends [never]
    ? unknown
    : { readonly params: Params<P> }
/** What a call sends: each declared part as its typed value, and the template's params. */
export type Request<P extends string, S> = PathPart<P, S> & Part<S, "query"> & Part<S, "headers"> & Part<S, "body">
type Arguments<P extends string, S> =
  {} extends Request<P, S> ? readonly [parts?: Request<P, S>] : readonly [parts: Request<P, S>]

function wire(schema: Any | undefined, value: unknown): unknown {
  if (schema === undefined) return value
  const result = encode(schema, value)
  // A value the schema rejects already passed its type: this is a bug, so it is a defect.
  if (result._tag === "Err") throw new Error("Request encoding failed", { cause: result.error })
  return result.value
}

function entries(value: unknown): ReadonlyArray<readonly [string, unknown]> {
  return typeof value === "object" && value !== null ? Object.entries(value) : []
}

/** Segments the URL parser resolves away or collapses, so they would reach another route. */
const unsafe = new Set(["", ".", ".."])

function target(endpoint: Endpoint, parts: Readonly<Record<string, unknown>>): string | TransportError {
  const params = new Map(entries(wire(endpoint.spec.params, parts["params"])))
  for (const name of names(endpoint.path)) {
    const value = String(params.get(name))
    if (unsafe.has(value))
      return new TransportError({
        method: endpoint.method,
        url: endpoint.path,
        cause: new TypeError(`Path param ${name} cannot be ${JSON.stringify(value)}`),
      })
  }
  const path = endpoint.path.replaceAll(/:([A-Za-z_$][\w$]*)/gu, (_, name: string) =>
    encodeURIComponent(String(params.get(name))),
  )
  const search = new URLSearchParams()
  for (const [key, value] of entries(wire(endpoint.spec.query, parts["query"]))) {
    if (value === undefined) continue
    for (const item of Array.isArray(value) ? (value as ReadonlyArray<unknown>) : [value])
      search.append(key, String(item))
  }
  const query = search.toString()
  return query === "" ? path : `${path}?${query}`
}

function parsed(response: Response, text: string): unknown {
  try {
    return text === "" ? undefined : JSON.parse(text)
  } catch (cause) {
    return new DecodeError({ ...described(response), status: response.status, cause })
  }
}

/**
 * Call an endpoint through the client service. The parts encode with the
 * contract's schemas. A 2xx body decodes through `success`; a listed error's
 * status decodes back into that error, so it fails with the same tag the
 * server raised; any other status fails with `StatusError`.
 *
 * @example
 * ```ts
 * const folder = yield* Api.call(getFolder, { params: { folderId } })
 * ```
 */
export function call<M extends Method, P extends string, S extends Spec>(
  endpoint: Endpoint<M, P, S>,
  ...[parts]: Arguments<P, S>
): Fx<Success<S>, ListedErrors<S> | TransportError | StatusError | DecodeError, Key> {
  const { spec } = endpoint
  return makeFx<unknown, unknown, Key>(function* () {
    const given = (parts ?? {}) as Readonly<Record<string, unknown>>
    const headers = new Headers()
    for (const [name, value] of entries(wire(spec.headers, given["headers"]))) headers.set(name, String(value))
    let content: string | undefined
    const payload = spec.body === undefined ? undefined : wire(spec.body, given["body"])
    // A body schema that accepts undefined sends no body, which the server decodes as undefined.
    if (payload !== undefined) {
      headers.set("content-type", "application/json")
      content = JSON.stringify(payload)
    }
    headers.set("accept", "application/json")
    const url = target(endpoint as Endpoint, given)
    if (url instanceof TransportError) return yield* err(url)
    const response = yield* execute(url, {
      method: endpoint.method,
      headers,
      ...(content === undefined ? {} : { body: content }),
    })
    const failures = Object.values(spec.errors ?? {}).filter((failure) => failure.status === response.status)
    const success = response.status >= 200 && response.status <= 299
    if (!success && failures.length === 0)
      return yield* err(new StatusError({ ...described(response), status: response.status, response }))

    const text = yield* read(response)
    const value = parsed(response, text)
    if (value instanceof DecodeError && success) return yield* err(value)
    const decoding = (schema: Any) => decode(schema, value)
    if (success) {
      if (spec.success === undefined) return undefined
      const result = decoding(spec.success)
      if (result._tag === "Err")
        return yield* err(new DecodeError({ ...described(response), status: response.status, cause: result.error }))
      return result.value
    }
    for (const failure of failures) {
      const result = decoding(failure.schema)
      if (result._tag === "Ok") return yield* err(result.value)
    }
    // No listed error matches, as when a built-in failure shares the status: the response is unexpected.
    const unread = new Response(text, {
      status: response.status,
      statusText: response.statusText,
      headers: response.headers,
    })
    return yield* err(new StatusError({ ...described(response), status: response.status, response: unread }))
  }) as Fx<Success<S>, ListedErrors<S> | TransportError | StatusError | DecodeError, Key>
}
