import { FxTypeId } from "../fx/fx.types.ts"
import type { AnyTaggedError, SerializedTaggedError, TaggedErrorFactory } from "./data.tagged-error.types.ts"

/* oxlint-disable no-unsafe-type-assertion -- Tagged error factories intentionally cast to preserve ergonomic constructor signatures and Fx marker channels. */

/** Payload keys the constructor sets itself or never copies: identity, serialization, message and cause. */
const OWNED_KEYS: ReadonlySet<string> = new Set(["_tag", "name", "toJSON", "message", "cause"])

/**
 * Describe any value as text without throwing: strings as they are, other
 * values as JSON when they have a JSON form, otherwise through `String`.
 *
 * @internal
 */
export const describe = (value: unknown): string => {
  if (typeof value === "string") return value
  try {
    return JSON.stringify(value) ?? String(value)
  } catch {
    try {
      return String(value)
    } catch {
      return Object.prototype.toString.call(value)
    }
  }
}

const indent = (text: string): string => text.replaceAll("\n", "\n  ")

/** The `Caused by:` block appended to a stack: the cause's own stack, or a description of a non-Error cause. */
const causedBy = (cause: unknown): string => {
  const trace = cause instanceof Error ? (cause.stack ?? `${cause.name}: ${cause.message}`) : describe(cause)
  return `\n  Caused by: ${indent(trace)}`
}

const isTaggedError = (value: unknown): value is AnyTaggedError => {
  if (!(value instanceof Error)) return false
  const { _tag: tag, toJSON } = value as { readonly _tag?: unknown; readonly toJSON?: unknown }
  return typeof tag === "string" && typeof toJSON === "function"
}

/**
 * Serialize a value nested in a tagged error: a tagged error as its `toJSON`
 * envelope, a native error as `{ name, message, stack, cause }`, anything else
 * as is. `seen` holds the errors above this one, to stop a cyclic cause chain.
 */
const serialize = (value: unknown, seen: ReadonlyArray<unknown>): unknown => {
  if (!(value instanceof Error)) return value
  if (seen.includes(value)) return "[Circular]"
  const next = [...seen, value]
  if (isTaggedError(value)) return serializeTagged(value, next)
  return {
    name: value.name,
    message: value.message,
    stack: value.stack,
    ...(value.cause === undefined ? {} : { cause: serialize(value.cause, next) }),
  }
}

const serializeTagged = (error: Readonly<AnyTaggedError>, seen: ReadonlyArray<unknown>): SerializedTaggedError => {
  const { _tag: tag, name, message, stack, cause } = error
  const fields: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(error)) {
    if (!OWNED_KEYS.has(key)) fields[key] = serialize(value, seen)
  }
  return {
    _tag: tag,
    name,
    message,
    ...fields,
    ...(stack === undefined ? {} : { stack }),
    ...(cause === undefined ? {} : { cause: serialize(cause, seen) }),
  }
}

/**
 * Create a class-based tagged error type (Effect-style syntax).
 * Returns a class that can be extended to create custom error types.
 * Errors are native Error objects with proper stack traces and instanceof support.
 * Implements Yieldable protocol so errors can be directly yielded in Fx.gen computations.
 *
 * - `message` is the payload's `message`, or the tag when the payload has none.
 * - A payload `cause` becomes the native `Error` cause, and its stack is
 *   appended to the error's stack as an indented `Caused by:` block.
 * - `JSON.stringify(error)` keeps the tag, name, message, stack, payload and
 *   cause; a cause that is itself an error is serialized the same way.
 * - The payload may not declare `_tag`, `name` or `toJSON`.
 * - `MyError.is(value)` checks for one class; `TaggedError.is(value)` checks
 *   for any tagged error.
 *
 * The constructor never throws.
 *
 * @template Tag - The error tag (discriminator string)
 * @param tag - The error tag
 * @returns A class that can be extended with custom data
 *
 * @example
 * ```ts
 * // Error with data
 * class NotFoundError extends TaggedError("NotFoundError")<{ id: string }> {}
 * const err = new NotFoundError({ id: "123" })
 * err.id // "123"
 * err._tag // "NotFoundError"
 * err.message // "NotFoundError"
 *
 * // Error without data
 * class UnauthorizedError extends TaggedError("UnauthorizedError") {}
 * const err2 = new UnauthorizedError()
 *
 * // Message and cause
 * class QueryFailed extends TaggedError("QueryFailed")<{
 *   readonly query: string
 *   readonly message: string
 *   readonly cause: unknown
 * }> {}
 * const failed = new QueryFailed({ query: sql, message: "orders lookup failed", cause: pgError })
 * failed.stack // "QueryFailed: orders lookup failed\n    at …\n  Caused by: Error: connection refused\n      at …"
 * JSON.stringify(failed) // {"_tag":"QueryFailed","name":"QueryFailed","message":"orders lookup failed","query":"…","stack":"…","cause":{…}}
 *
 * // Direct yielding in Fx.gen computation
 * const program = Fx.gen(function* () {
 *   yield* new NotFoundError({ id: "123" })  // Short-circuits with error
 * })
 *
 * // Guards
 * NotFoundError.is(value) // value is NotFoundError
 * TaggedError.is(value) // value is AnyTaggedError
 * ```
 */
export function TaggedError<Tag extends string>(tag: Tag): TaggedErrorFactory<Tag> {
  return class TaggedErrorImpl extends Error {
    static readonly _tag: Tag = tag
    readonly _tag: Tag = tag

    readonly [FxTypeId] = {}

    static is(value: unknown): boolean {
      return value instanceof this
    }

    constructor(data?: Readonly<Record<string, unknown>>) {
      const message = typeof data?.["message"] === "string" ? data["message"] : tag
      const cause = data?.["cause"]
      super(message, cause === undefined ? undefined : { cause })
      Object.setPrototypeOf(this, new.target.prototype)
      this.name = tag
      if (data !== undefined) {
        for (const key of Object.keys(data)) {
          if (!OWNED_KEYS.has(key)) (this as unknown as Record<string, unknown>)[key] = data[key]
        }
      }
      if (cause !== undefined) this.stack = `${this.stack ?? `${tag}: ${message}`}${causedBy(cause)}`
    }

    toJSON(): SerializedTaggedError {
      return serializeTagged(this, [this])
    }

    *[Symbol.iterator](): Generator<this, never, unknown> {
      yield this
      throw new Error("Unreachable: Fx.gen should short-circuit on error")
    }
  } as unknown as TaggedErrorFactory<Tag>
}

/**
 * Check whether a value is any error built by `TaggedError`: an `Error` with a
 * string `_tag` and a `toJSON` method.
 *
 * @example
 * ```ts
 * TaggedError.is(new NotFoundError({ id: "123" })) // true
 * TaggedError.is(new Error("boom")) // false
 * ```
 */
TaggedError.is = isTaggedError

/* oxlint-enable no-unsafe-type-assertion */
