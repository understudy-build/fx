import type { Literal } from "./schema.issue.ts"
import { make } from "./schema.make.ts"
import { mismatch, none } from "./schema.node.ts"
import type { Schema } from "./schema.types.ts"

/** One of the given literal values. */
export const literal = <const L extends readonly [Literal, ...Array<Literal>]>(...values: L): Schema<L[number]> =>
  make({
    kind: "literal",
    values,
    // oxlint-disable-next-line no-unsafe-type-assertion -- includes() is the membership test itself.
    run: (value, context) => (values.includes(value as Literal) ? value : mismatch(context, value, none, values)),
  })
