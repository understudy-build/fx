/**
 * Apply a function type to an argument type, extracting the return type.
 * This handles generic functions better than ReturnType by constraining inference.
 */

import type { λ } from "./lambda.types.ts"

export type ApplyFn<F extends λ, Arg> = F extends (arg: Arg) => infer R
  ? R // oxlint-disable-next-line no-explicit-any
  : F extends (arg: any) => infer R
    ? R
    : never
