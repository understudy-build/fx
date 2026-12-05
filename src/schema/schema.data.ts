import { struct as dataStruct } from "../data/data.struct.ts"
import { tagged as dataTagged } from "../data/data.tagged.ts"
import type { StructuralRecord, StructValue, TaggedPayload } from "../data/data.types.ts"
import { createEqualsMethod, createHashMethod } from "../equality/equality.ts"
import type { Result } from "../result/result.types.ts"
import type { Prettify } from "../shared/type-utils.types.ts"
import type { SchemaError } from "./schema.error.ts"
import { literal } from "./schema.literal.ts"
import { make, runner } from "./schema.make.ts"
import { Fail, isRecord, kinds, mismatch } from "./schema.node.ts"
import type { Node, ObjectNode, Run } from "./schema.node.ts"
import { object, objectNode } from "./schema.object.ts"
import type { Fields, ObjectEncoded, ObjectType, Schema } from "./schema.types.ts"

/** Data values hold structural values only: primitives, arrays and plain records. */
type Structural<F extends Fields> = [ObjectType<F>] extends [StructuralRecord]
  ? unknown
  : { readonly "~structural": "Schema.struct() and Schema.tagged() fields must decode to structural values" }

/** A schema that decodes to a frozen `Data.struct` value, and a constructor for one. */
export type Struct<F extends Fields> = Schema<StructValue<ObjectType<F>>, ObjectEncoded<F>> & {
  readonly fields: F
  /** Build a value from typed fields. Fails with the same `Schema.Error` as `Schema.decode`. */
  (input: ObjectEncoded<F>): Result<StructValue<ObjectType<F>>, SchemaError>
}

export type TaggedValue<Tag extends string, F extends Fields> = Prettify<ObjectType<F> & { readonly _tag: Tag }>

/** A schema that decodes to a frozen `Data.tagged` value, and a constructor for one. */
export type Tagged<Tag extends string, F extends Fields> = Schema<
  TaggedValue<Tag, F>,
  Prettify<ObjectEncoded<F> & { readonly _tag: Tag }>
> & {
  readonly _tag: Tag
  readonly fields: F
  /** Build a value from typed fields; the tag is added. Fails with the same `Schema.Error` as `Schema.decode`. */
  (input: ObjectEncoded<F>): Result<TaggedValue<Tag, F>, SchemaError>
  equals(a: TaggedValue<Tag, F>, b: TaggedValue<Tag, F>): boolean
  hash(value: TaggedValue<Tag, F>): number
}

/** A callable schema: calling it decodes the typed input it is given. */
function constructor(node: Node, prepare: (input: Record<string, unknown>) => unknown, members: object) {
  const decode = runner(node, "decode")
  return Object.assign((input: Record<string, unknown>) => decode(prepare(input)), make(node), members)
}

/**
 * Plain fields that decode to a frozen value with structural `equals()` and
 * `hash()`. `Schema.is` also requires the value to be such a struct.
 */
export function struct<const F extends Fields>(fields: F & Structural<F>): Struct<F> {
  const shape: DataShape = {
    kind: "struct",
    inner: objectNode(object(fields)),
    // oxlint-disable-next-line no-unsafe-type-assertion -- Structural<F> proved the fields are structural values.
    make: (decoded) => dataStruct(decoded as StructuralRecord),
  }
  const node: Node = { ...shape, run: runData(shape) }
  // oxlint-disable-next-line no-unsafe-type-assertion -- the struct node decodes to StructValue<ObjectType<F>>.
  return constructor(node, (input) => input, { fields }) as unknown as Struct<F>
}

/**
 * A `_tag` and plain fields that decode to a frozen tagged value. The wire
 * form carries the `_tag`, so `Schema.union(...)` of tagged variants
 * dispatches on it.
 */
export function tagged<const Tag extends string, const F extends Fields>(
  tag: Tag,
  fields: F & Structural<F> & { readonly _tag?: never },
): Tagged<Tag, F> {
  const value = dataTagged(tag)<TaggedPayload>()
  const shape: DataShape = {
    kind: "tagged",
    tag,
    inner: objectNode(object({ ...fields, _tag: literal(tag) })),
    // oxlint-disable-next-line no-unsafe-type-assertion -- the object node proved the payload's fields.
    make: ({ _tag, ...payload }) => value(payload as TaggedPayload),
  }
  const node: Node = { ...shape, run: runData(shape) }
  const members = {
    _tag: tag,
    fields,
    equals: createEqualsMethod<Tag, ObjectType<F>>(tag),
    hash: createHashMethod<Tag, ObjectType<F>>(tag),
  }
  // oxlint-disable-next-line no-unsafe-type-assertion -- the tagged node decodes to TaggedValue<Tag, F>.
  return constructor(node, (input) => ({ ...input, _tag: tag }), members) as unknown as Tagged<Tag, F>
}

type DataShape =
  | { readonly kind: "struct"; readonly inner: ObjectNode; readonly make: (fields: Record<string, unknown>) => object }
  | {
      readonly kind: "tagged"
      readonly tag: string
      readonly inner: ObjectNode
      readonly make: (fields: Record<string, unknown>) => object
    }

const isOwnMethod = (value: object, key: string) => {
  const descriptor = Object.getOwnPropertyDescriptor(value, key)
  return descriptor !== undefined && typeof descriptor.value === "function"
}

/** A frozen Data value: a struct owns `equals` and `hash`; a tagged value owns its `_tag`. */
function isDataValue(node: DataShape, value: unknown): boolean {
  if (!isRecord(value) || !Object.isFrozen(value)) return false
  if (node.kind === "tagged") return Object.getOwnPropertyDescriptor(value, "_tag")?.value === node.tag
  return isOwnMethod(value, "equals") && isOwnMethod(value, "hash")
}

/** Decode the fields, then build a Data value. `is` also requires the value to be one already. */
const runData =
  (node: DataShape): Run =>
  (value, context) => {
    if (context.mode === "is" && !isDataValue(node, value)) return mismatch(context, value, kinds.object)
    const output = node.inner.run(value, context)
    if (output === Fail || context.mode !== "decode") return output
    // oxlint-disable-next-line no-unsafe-type-assertion -- object nodes build plain records.
    return node.make(output as Record<string, unknown>)
  }
