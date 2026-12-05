import { encode } from "../schema/schema.ts"
import type { Any, Type } from "../schema/schema.types.ts"

export type Init = {
  readonly status?: number
  readonly headers?: HeadersInit
}

type JsonShape<T> = T extends string | number | boolean | null
  ? T
  : T extends readonly unknown[]
    ? { [K in keyof T]: JsonShape<T[K]> }
    : T extends (...args: never[]) => unknown
      ? never
      : T extends object
        ? { [K in keyof T]: JsonShape<T[K]> }
        : never
type IsJson<T> = 0 extends 1 & T ? false : [T] extends [JsonShape<T>] ? true : false
/** Passes when `T` is JSON; otherwise names the fix. */
type JsonCheck<T> =
  IsJson<T> extends true
    ? unknown
    : { readonly "Server.json needs a JSON value or a schema that encodes to JSON": never }

/** Read each property once; never invoke toJSON or silently coerce invalid values. */
function serialize(value: unknown): string {
  const ancestors = new Set<object>()
  function visit(item: unknown): string {
    if (item === null) return "null"
    if (typeof item === "string" || typeof item === "boolean") return JSON.stringify(item)
    if (typeof item === "number" && Number.isFinite(item)) return String(item)
    if (typeof item !== "object") throw new TypeError("Response is not JSON")
    if (ancestors.has(item)) throw new TypeError("Response contains a cycle")
    ancestors.add(item)
    try {
      if (Array.isArray(item)) return `[${item.map((entry: unknown) => visit(entry)).join(",")}]`
      const prototype: unknown = Object.getPrototypeOf(item)
      if (prototype !== Object.prototype && prototype !== null)
        throw new TypeError("Response contains a class instance")
      const fields: string[] = []
      for (const [key, field] of Object.entries(item)) {
        if (field !== undefined) fields.push(`${JSON.stringify(key)}:${visit(field)}`)
      }
      return `{${fields.join(",")}}`
    } finally {
      ancestors.delete(item)
    }
  }
  return visit(value)
}

/** A JSON response from an already encoded value. */
export function reply(value: unknown, init: Init = {}): Response {
  const headers = new Headers(init.headers)
  headers.set("content-type", "application/json; charset=utf-8")
  return new Response(serialize(value), { status: init.status ?? 200, headers })
}

/**
 * A JSON response. With `schema`, the value encodes through it first; a value
 * the schema rejects is a bug and throws, so the request answers 500.
 *
 * @example
 * ```ts
 * return Server.json(folder, { schema: Folder, status: 201 })
 * ```
 */
export function json<S extends Any>(value: Type<S>, options: Init & { readonly schema: S }): Response
export function json<T>(value: T & JsonCheck<T>, options?: Init & { readonly schema?: undefined }): Response
export function json(value: unknown, options: Init & { readonly schema?: Any | undefined } = {}): Response {
  if (options.schema === undefined) return reply(value, options)
  const encoded = encode(options.schema, value)
  if (encoded._tag === "Err") throw new Error("Response encoding failed", { cause: encoded.error })
  return reply(encoded.value, options)
}

/** A response without a body. */
export const empty = (status: number, options: { readonly headers?: HeadersInit } = {}): Response =>
  new Response(null, { status, headers: new Headers(options.headers) })

/** A redirect to `url`, 302 unless `status` says otherwise. */
export const redirect = (url: string | URL, status: 301 | 302 | 303 | 307 | 308 = 302): Response =>
  new Response(null, { status, headers: { location: String(url) } })
