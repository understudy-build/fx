import * as Context from "../context/context.ts"
import { MissingServiceError } from "./service.ts"
import type { Tag as ServiceTag } from "./service.ts"

/* oxlint-disable typescript-eslint/no-unsafe-type-assertion -- The interpreter resolves service tags against an erased Context requirement set. */

type ServiceResolution =
  | { readonly _tag: "Found"; readonly value: unknown }
  | { readonly _tag: "Missing"; readonly error: MissingServiceError }

/** Narrow an erased yielded value to a service request, including tags from another copy of this package. */
export function asTag(value: unknown): ServiceTag<unknown> | undefined {
  const isTag =
    ((typeof value === "object" && value !== null) || typeof value === "function") &&
    "_tag" in value &&
    value._tag === "Service" &&
    "key" in value &&
    typeof value.key === "string"
  return isTag ? (value as ServiceTag<unknown>) : undefined
}

/** Resolve a yielded service request while keeping presence separate from value. */
export function resolveService<R>(ctx: Context.Context<R>, value: unknown): ServiceResolution | undefined {
  const request = asTag(value)
  if (request === undefined) return undefined

  try {
    return { _tag: "Found", value: Context.get(ctx as Context.Context<string>, request) }
  } catch (error) {
    if (!(error instanceof MissingServiceError)) throw error
    return { _tag: "Missing", error }
  }
}
