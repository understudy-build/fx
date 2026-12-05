import { makeFx } from "../fx/fx.make.ts"
import { interruptibleAsync } from "../fx/fx.runtime.ts"
import { err } from "../fx/fx.ts"
import type { Fx } from "../fx/fx.types.ts"
import { err as resultErr, ok as resultOk } from "../result/result.ts"
import type { Result } from "../result/result.types.ts"
import { coerce } from "../schema/schema.coerce.ts"
import { SchemaError } from "../schema/schema.error.ts"
import type { Issue } from "../schema/schema.issue.ts"
import { decode } from "../schema/schema.ts"
import type { Any, Encoded, Type } from "../schema/schema.types.ts"
import { tag } from "../service/service.ts"
import type { Key as ServiceKey } from "../service/service.ts"
import { InvalidRequest, PayloadTooLarge, UnsupportedMediaType } from "./server.failures.ts"
import type { Part } from "./server.failures.ts"

/** The Web request being served. `Server.handler` and `Node.serve` provide it per request. */
export const Request = tag<globalThis.Request>()("@understudy-build/fx/http/Request")
export type Key = ServiceKey<typeof Request>

/** 1 MiB. */
const limit = 1_048_576

type Read = { readonly limit: number; readonly bytes: Promise<Result<Uint8Array, PayloadTooLarge>> }

/** Each body is read once per request, so a middleware and the handler can both read it. */
const reads = new WeakMap<globalThis.Request, Read>()

async function collect(request: globalThis.Request, max: number): Promise<Result<Uint8Array, PayloadTooLarge>> {
  const length = request.headers.get("content-length")
  if (length !== null && Number(length) > max) return resultErr(new PayloadTooLarge({ limit: max }))
  if (request.body === null) return resultOk(new Uint8Array())
  const reader = request.body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  for (;;) {
    // oxlint-disable-next-line no-await-in-loop -- Chunks arrive in order and the limit is checked per chunk.
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > max) {
      // oxlint-disable-next-line no-await-in-loop -- Cancel once, then stop reading.
      await reader.cancel()
      return resultErr(new PayloadTooLarge({ limit: max }))
    }
    chunks.push(value)
  }
  const joined = new Uint8Array(size)
  let offset = 0
  for (const chunk of chunks) {
    joined.set(chunk, offset)
    offset += chunk.byteLength
  }
  return resultOk(joined)
}

/** The body's bytes within `max`. A later read with a lower limit still sees the bytes the first read kept. */
function bytes(request: globalThis.Request, max: number): Fx<Uint8Array, PayloadTooLarge> {
  return makeFx<Uint8Array, PayloadTooLarge>(function* () {
    let read = reads.get(request)
    if (read === undefined) {
      read = { limit: max, bytes: collect(request, max) }
      reads.set(request, read)
    }
    const pending = read.bytes
    const result = yield* interruptibleAsync(
      () => pending.then(resultOk),
      () => undefined,
    )
    if (result._tag === "Err") return yield* err(new PayloadTooLarge({ limit: Math.min(max, read.limit) }))
    if (result.value.byteLength > max) return yield* err(new PayloadTooLarge({ limit: max }))
    return result.value
  })
}

function rejected(part: Part, issue: Issue): Fx<never, InvalidRequest> {
  return err(new InvalidRequest({ part, cause: new SchemaError({ issues: [issue] }) }))
}

/** Decode one part. A rejected value raises `InvalidRequest`; a throwing transform or check is a bug and defects. */
export function decoded<S extends Any>(schema: S, part: Part, value: unknown): Fx<Type<S>, InvalidRequest> {
  return makeFx<Type<S>, InvalidRequest>(function* () {
    const result = decode(schema, part === "body" ? value : coerce(schema, value))
    if (result._tag === "Err") return yield* err(new InvalidRequest({ part, cause: result.error }))
    return result.value
  })
}

/** Repeated keys become arrays of their values in order. */
export function searchOf(url: URL): Readonly<Record<string, string | ReadonlyArray<string>>> {
  const values: Record<string, string | string[]> = {}
  for (const [key, value] of url.searchParams) {
    const current = values[key]
    if (current === undefined) values[key] = value
    else if (typeof current === "string") values[key] = [current, value]
    else current.push(value)
  }
  return values
}

/** Lowercase keys; duplicates join with ", " except `set-cookie`, which stays a list. */
export function headersOf(source: Headers): Readonly<Record<string, string | ReadonlyArray<string>>> {
  const values: Record<string, string | ReadonlyArray<string>> = {}
  for (const [name, value] of source) if (name !== "set-cookie") values[name] = value
  const cookies = source.getSetCookie()
  if (cookies.length > 0) values["set-cookie"] = cookies
  return values
}

type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false
type ParamsCheck<S extends Any, P> =
  Same<keyof Encoded<S>, keyof P> extends true
    ? unknown
    : {
        readonly [
          K in `Params schema keys must match the route template: ${Extract<keyof Encoded<S> | keyof P, string>}`
        ]: never
      }

/**
 * Decode the params a route handler receives. The schema's keys must be the
 * template's param names.
 *
 * @example
 * ```ts
 * Server.get("/:folderId", (params) => Fx.gen(function* () {
 *   const { folderId } = yield* Server.params(FolderParams, params)
 * }))
 * ```
 */
export const params = <S extends Any, const P extends Readonly<Record<string, string>>>(
  schema: S & ParamsCheck<S, P>,
  raw: P,
): Fx<Type<S>, InvalidRequest> => decoded(schema, "params", raw)

/** Decode the query string. A repeated key becomes an array. */
export const query = <S extends Any>(schema: S): Fx<Type<S>, InvalidRequest, Key> =>
  makeFx<Type<S>, InvalidRequest, Key>(function* () {
    const request = yield* Request
    return yield* decoded(schema, "query", searchOf(new URL(request.url)))
  })

/** Decode the headers, with lowercase names. */
export const headers = <S extends Any>(schema: S): Fx<Type<S>, InvalidRequest, Key> =>
  makeFx<Type<S>, InvalidRequest, Key>(function* () {
    const request = yield* Request
    return yield* decoded(schema, "headers", headersOf(request.headers))
  })

/** The body as text, within `limit` bytes (1 MiB by default). */
export const text = (options: { readonly limit?: number } = {}): Fx<string, PayloadTooLarge, Key> =>
  makeFx<string, PayloadTooLarge, Key>(function* () {
    const request = yield* Request
    return new TextDecoder().decode(yield* bytes(request, options.limit ?? limit))
  })

function media(request: globalThis.Request): string | undefined {
  const type = request.headers.get("content-type")
  return type === null ? undefined : (type.split(";")[0] ?? "").trim().toLowerCase()
}

/**
 * Decode a JSON body within `limit` bytes (1 MiB by default). The content
 * type must be `application/json`. A request without a body decodes
 * `undefined`, so the schema decides whether a body is required.
 */
export const body = <S extends Any>(
  schema: S,
  options: { readonly limit?: number } = {},
): Fx<Type<S>, InvalidRequest | PayloadTooLarge | UnsupportedMediaType, Key> =>
  makeFx<Type<S>, InvalidRequest | PayloadTooLarge | UnsupportedMediaType, Key>(function* () {
    const request = yield* Request
    const type = media(request)
    if (type !== undefined && type !== "application/json")
      return yield* err(new UnsupportedMediaType({ contentType: type }))
    const read = yield* bytes(request, options.limit ?? limit)
    if (read.byteLength === 0) {
      if (type === undefined) return yield* decoded(schema, "body", undefined)
      return yield* rejected("body", { _tag: "Missing", path: [] })
    }
    if (type === undefined) return yield* err(new UnsupportedMediaType({ contentType: "" }))
    let value: unknown
    try {
      value = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(read))
    } catch {
      return yield* rejected("body", { _tag: "Custom", path: [], name: "json" })
    }
    return yield* decoded(schema, "body", value)
  })
