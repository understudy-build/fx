import { describe, TaggedError } from "../data/data.tagged-error.ts"

/**
 * A value thrown inside `Result.fromTry` without a `catch` handler. `cause` is
 * the thrown value as it was thrown; `message` is its message when it is an
 * `Error`, otherwise a description of it.
 *
 * @example
 * ```ts
 * import { Result } from "@understudy-build/fx"
 *
 * const parsed = Result.fromTry(() => JSON.parse("{"))
 * // => Err(ThrownError) whose cause is the SyntaxError
 * ```
 */
export class ThrownError extends TaggedError("ThrownError")<{ readonly cause: unknown; readonly message: string }> {
  constructor({ cause }: { readonly cause: unknown }) {
    super({ cause, message: cause instanceof Error ? cause.message : describe(cause) })
  }
}
