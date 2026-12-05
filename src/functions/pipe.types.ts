// ============================================================================
// Shared utilities
// ============================================================================

import type { ApplyFn } from "../shared/apply-fn.types.ts"
import type { λ } from "../shared/lambda.types.ts"

/**
 * Recursively compute the return type of a pipe chain.
 * Threads the actual types through each function for better generic inference.
 */
// oxlint-disable-next-line no-explicit-any
export type PipeReturn<Fns extends λ[], Input> = Fns extends [infer First extends λ, ...infer Rest extends λ[]]
  ? PipeReturn<Rest, ApplyFn<First, Input>>
  : Input
