import { TaggedError } from "../data/data.tagged-error.ts"
import type { Issue } from "../schema/schema.issue.ts"

/**
 * Error returned when brand validation fails.
 * Carries the rejected value, the first issue's English message, and every schema issue.
 *
 * @template T - The type of the value that failed validation
 */
export class BrandError<T = unknown> extends TaggedError("BrandError")<{
  readonly value: T
  readonly message: string
  readonly issues: ReadonlyArray<Issue>
}> {}
