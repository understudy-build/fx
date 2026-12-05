// ============================================================================
// Flow types (function composition)
// ============================================================================

import type { ApplyFn } from "../shared/apply-fn.types.ts"
import type { λ } from "../shared/lambda.types.ts"

/**
 * The return type of a flow composition - a function with the first function's
 * parameters that returns the final computed type.
 */
// oxlint-disable-next-line no-explicit-any
export type FlowdFun<Fns extends λ[]> = Fns extends [infer First extends λ, ...any[]]
  ? (...args: Parameters<First>) => FlowReturn<Fns, ReturnType<First>>
  : never

/**
 * Recursively compute the return type of a flow chain.
 * Threads the actual types through each function for better generic inference.
 */
// oxlint-disable-next-line no-explicit-any
type FlowReturn<Fns extends λ[], Input> = Fns extends [any, infer Second extends λ, ...infer Rest extends λ[]]
  ? FlowReturn<[Second, ...Rest], ApplyFn<Second, Input>>
  : Input
