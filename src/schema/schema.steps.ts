import type { Branded } from "../brand/brand.types.ts"
import { StepId } from "./schema.node.ts"
import type { Meta } from "./schema.node.ts"
import type { Step } from "./schema.types.ts"

/**
 * Convert the value both ways. Both functions are total: anything that can
 * fail belongs in a check before the transform.
 *
 * Checks after a transform see the converted value; `encode` runs them on the
 * typed value before calling `encode`.
 */
export const transform = <A, B>(functions: {
  readonly decode: (value: A) => B
  readonly encode: (value: B) => A
}): Step<A, B> => ({
  [StepId]: { kind: "transform", decode: functions.decode, encode: functions.encode },
})

/** Brand the decoded type. Nothing changes at runtime: the checks before it are the proof. */
export const brand = <const Tag extends string, A = never>(tag: Tag): Step<A, Branded<A, Tag>> => ({
  [StepId]: { kind: "brand", tag },
})

/** Annotate the schema for `Schema.jsonSchema`. Examples are wire values. */
export const meta = <A>(annotations: Meta): Step<A, A> => ({ [StepId]: { kind: "meta", meta: annotations } })
