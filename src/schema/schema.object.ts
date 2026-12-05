import { make } from "./schema.make.ts"
import { Fail, FieldId, isRecord, kinds, mismatch, NodeId } from "./schema.node.ts"
import type { FieldNode, ObjectNode, Run, Unknown } from "./schema.node.ts"
import type {
  Any,
  Defaulted,
  Field,
  Fields,
  FieldSchema,
  ObjectEncoded,
  ObjectSchema,
  ObjectType,
  Optional,
  Type,
} from "./schema.types.ts"

function isField(field: Field): field is Optional<Any> | Defaulted<Any> {
  return FieldId in field
}

function fieldNode(field: Field): FieldNode {
  if (!isField(field)) return { presence: "required", node: field[NodeId] }
  if (field[FieldId] === "optional") return { presence: "optional", node: field.schema[NodeId] }
  return { presence: "defaulted", node: field.schema[NodeId], default: field.default }
}

/**
 * An object with the given fields. Unknown keys are stripped, or reported as
 * `Unexpected` issues with `{ unknown: "reject" }`. `encode` always strips them.
 */
export function object<const F extends Fields>(fields: F, options?: { readonly unknown?: Unknown }): ObjectSchema<F> {
  const nodes: Record<string, FieldNode> = {}
  for (const key of Object.keys(fields)) nodes[key] = fieldNode(fields[key]!)
  const shape = { fields: nodes, unknown: options?.unknown ?? "strip" }
  const schema = make<ObjectType<F>, ObjectEncoded<F>>({
    kind: "object",
    ...shape,
    run: runObject(shape),
  })
  return Object.assign(schema, { fields })
}

/** The object node behind a schema built by `object()`. */
export function objectNode(schema: Any): ObjectNode {
  const node = schema[NodeId]
  if (node.kind !== "object") throw new TypeError("Expected a schema built by Schema.object()")
  return node
}

const keep = <F extends Fields>(schema: ObjectSchema<Fields>, fields: F): ObjectSchema<F> =>
  object(fields, { unknown: objectNode(schema).unknown })

/** An object with only the given keys. */
export function pick<F extends Fields, const K extends keyof F & string>(
  schema: ObjectSchema<F>,
  keys: ReadonlyArray<K>,
): ObjectSchema<Pick<F, K>> {
  const fields: Partial<Record<K, Field>> = {}
  for (const key of keys) fields[key] = schema.fields[key]
  // oxlint-disable-next-line no-unsafe-type-assertion -- every key of K was copied above.
  return keep(schema, fields as Pick<F, K>)
}

/** An object without the given keys. */
export function omit<F extends Fields, const K extends keyof F & string>(
  schema: ObjectSchema<F>,
  keys: ReadonlyArray<K>,
): ObjectSchema<Omit<F, K>> {
  const removed: ReadonlySet<string> = new Set(keys)
  const fields = Object.fromEntries(Object.entries(schema.fields).filter(([key]) => !removed.has(key)))
  // oxlint-disable-next-line no-unsafe-type-assertion -- the filter removed exactly the keys of K.
  return keep(schema, fields as Omit<F, K>)
}

type Partial_<F extends Fields> = { readonly [K in keyof F]: Optional<FieldSchema<F[K]>> }

/**
 * An object whose keys may all be absent, for update bodies. Defaults are
 * dropped: an absent key means "leave it unchanged", not "reset it".
 */
export function partial<F extends Fields>(schema: ObjectSchema<F>): ObjectSchema<Partial_<F>> {
  const fields: Record<string, Optional<Any>> = {}
  for (const [key, field] of Object.entries(schema.fields)) {
    fields[key] = optional(isField(field) ? field.schema : field)
  }
  // oxlint-disable-next-line no-unsafe-type-assertion -- every field was wrapped in optional() above.
  return keep(schema, fields as Partial_<F>)
}

/**
 * A field whose key may be absent. With `{ default }`, decoding fills an
 * absent key, so the decoded key is always present and `encode` writes it back.
 */
export function optional<S extends Any>(schema: S): Optional<S>
export function optional<S extends Any>(schema: S, options: { readonly default: () => Type<S> }): Defaulted<S>
export function optional<S extends Any>(
  schema: S,
  options?: { readonly default: () => Type<S> },
): Optional<S> | Defaulted<S> {
  if (options === undefined) return { [FieldId]: "optional", schema }
  return { [FieldId]: "defaulted", schema, default: options.default }
}

const runObject = ({ fields, unknown }: Pick<ObjectNode, "fields" | "unknown">): Run => {
  const keys = Object.keys(fields)
  const nodes = keys.map((key) => fields[key]!)
  return (value, context) => {
    if (!isRecord(value)) return mismatch(context, value, kinds.object)
    const { mode, path } = context
    const build = mode !== "is"
    const output: Record<string, unknown> = {}
    let failed = false
    for (let index = 0; index < keys.length; index++) {
      const key = keys[index]!
      const field = nodes[index]!
      const input = value[key]
      if (input !== undefined || Object.hasOwn(value, key)) {
        path.push(key)
        const result = field.node.run(input, context)
        path.pop()
        if (result === Fail) failed = true
        else if (build) output[key] = result
      } else if (field.presence === "required" || (field.presence === "defaulted" && mode !== "decode")) {
        context.issues.push({ _tag: "Missing", path: [...path, key] })
        failed = true
      } else if (field.presence === "defaulted" && build) output[key] = field.default()
    }
    if (unknown === "reject" && mode === "decode") {
      for (const key of Object.keys(value)) {
        if (!Object.hasOwn(fields, key)) {
          context.issues.push({ _tag: "Unexpected", path: [...path, key] })
          failed = true
        }
      }
    }
    if (failed) return Fail
    return build ? output : value
  }
}
