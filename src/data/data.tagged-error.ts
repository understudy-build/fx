import { FxTypeId } from "../fx/fx.types.ts"
import type { TaggedErrorFactory } from "./data.tagged-error.types.ts"

/* oxlint-disable no-unsafe-type-assertion -- Tagged error factories intentionally cast to preserve ergonomic constructor signatures and Fx marker channels. */

/**
 * Create a class-based tagged error type (Effect-style syntax).
 * Returns a class that can be extended to create custom error types.
 * Errors are native Error objects with proper stack traces and instanceof support.
 * Implements Yieldable protocol so errors can be directly yielded in Fx.gen computations.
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
 * err.stack // Error stack trace
 *
 * // Error without data
 * class UnauthorizedError extends TaggedError("UnauthorizedError") {}
 * const err2 = new UnauthorizedError()
 *
 * // Direct yielding in Fx.gen computation
 * const program = Fx.gen(function* () {
 *   yield* new NotFoundError({ id: "123" })  // Short-circuits with error
 * })
 *
 * // instanceof checks work
 * if (err instanceof NotFoundError) {
 *   console.log(err.id)
 * }
 * ```
 */
export function TaggedError<Tag extends string>(tag: Tag): TaggedErrorFactory<Tag> {
  return class TaggedErrorImpl<Data extends object = object> extends Error {
    static readonly _tag: Tag = tag
    readonly _tag: Tag = tag

    readonly [FxTypeId] = {}

    constructor(...args: keyof Data extends never ? [] : [data: Data]) {
      super(tag)
      this.name = tag
      const data = args[0]
      if (data) Object.assign(this, data)
      Object.setPrototypeOf(this, new.target.prototype)
    }

    *[Symbol.iterator](): Generator<this, never, unknown> {
      yield this
      throw new Error("Unreachable: Fx.gen should short-circuit on error")
    }
  } as unknown as TaggedErrorFactory<Tag>
}

/* oxlint-enable no-unsafe-type-assertion */
