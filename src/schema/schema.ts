/**
 * Two-way schemas owned by fx.
 *
 * **Mental model**
 * - A `Schema<T, E>` decodes an `E` wire value into a `T` and encodes a `T`
 *   back into an `E`. For most schemas the two sides are the same type.
 * - `Schema.pipe(schema, ...steps)` adds checks, transforms, brands and
 *   annotations. Checks stay data, so `Schema.jsonSchema` can read them.
 * - Validation is pure and sync: `decode` and `encode` return a `Result`,
 *   which works with `yield*` inside `Fx.gen`.
 * - Every function takes the schema first; omit the value to get a reusable function.
 *
 * **Errors**
 * - `Schema.Error` (`_tag: "SchemaError"`) lists every `Schema.Issue`, each with its path.
 * - Issues never hold the rejected value. `Schema.message(issue)` describes one in English.
 *
 * **Gotchas**
 * - `object` strips unknown keys; pass `{ unknown: "reject" }` to report them.
 * - `optional` means the key may be absent. It does not accept `undefined`.
 * - `number()` accepts finite numbers only.
 * - Checks and transforms must not throw: a throw is a defect and is rethrown.
 * - `is` and `refine` validate in place and never run transforms, so they need
 *   a schema whose decoded type is its encoded type.
 *
 * @module
 */
import type { Result } from "../result/result.types.ts"
import type { Prettify } from "../shared/type-utils.types.ts"
import { isoDateTimeWording, jsonWording } from "./schema.checks.ts"
import type { SchemaError } from "./schema.error.ts"
import { isDateTime } from "./schema.format.ts"
import type { Issue } from "./schema.issue.ts"
import { phrase } from "./schema.issue.ts"
import { literal } from "./schema.literal.ts"
import { execute, make, runner } from "./schema.make.ts"
import { checkIssue, Fail, isRecord, kinds, mismatch, NodeId, StepId } from "./schema.node.ts"
import type { Context, Node, Run, StepNode } from "./schema.node.ts"
import { object } from "./schema.object.ts"
import { transform } from "./schema.steps.ts"
import type {
  Any,
  Encoded,
  Fields,
  ObjectEncoded,
  ObjectType,
  Refine as Refined,
  Schema,
  Step,
  Type,
} from "./schema.types.ts"

export { SchemaError as Error } from "./schema.error.ts"
export { message } from "./schema.message.ts"
export type {
  Check,
  Custom,
  Issue,
  Kind,
  Literal,
  Missing,
  Mismatch,
  Path,
  Received,
  Unexpected,
  Union as UnionIssue,
} from "./schema.issue.ts"
export type {
  Any,
  Defaulted,
  Encoded,
  Field,
  Fields,
  ObjectSchema,
  Optional,
  Refine,
  Schema,
  Step,
  Type,
} from "./schema.types.ts"
export { brand, meta, transform } from "./schema.steps.ts"
export { object, omit, optional, partial, pick } from "./schema.object.ts"
export { struct, tagged } from "./schema.data.ts"
export type { Struct, Tagged, TaggedValue } from "./schema.data.ts"
export { union } from "./schema.union.ts"
export { literal } from "./schema.literal.ts"
export { jsonSchema } from "./schema.json-schema.ts"
export type { JsonSchema } from "./schema.json-schema.ts"
export { coerce } from "./schema.coerce.ts"
export {
  check,
  email,
  integer,
  isoDate,
  isoDateTime,
  length,
  max,
  maxLength,
  min,
  minLength,
  pattern,
  url,
  uuid,
} from "./schema.checks.ts"

const runString: Run = (value, context) => (typeof value === "string" ? value : mismatch(context, value, kinds.string))
const runNumber: Run = (value, context) =>
  typeof value === "number" && Number.isFinite(value) ? value : mismatch(context, value, kinds.number)
const runBoolean: Run = (value, context) =>
  typeof value === "boolean" ? value : mismatch(context, value, kinds.boolean)
const runNull: Run = (value, context) => (value === null ? value : mismatch(context, value, kinds.null))
const runUndefined: Run = (value, context) => (value === undefined ? value : mismatch(context, value, kinds.undefined))
const runUnknown: Run = (value) => value

/** A string. */
export const string = (): Schema<string> => make({ kind: "string", run: runString })

/** A finite number: `NaN` and `±Infinity` are rejected. */
export const number = (): Schema<number> => make({ kind: "number", run: runNumber })

/** A boolean. */
export const boolean = (): Schema<boolean> => make({ kind: "boolean", run: runBoolean })

const null_ = (): Schema<null> => make({ kind: "null", run: runNull })
const undefined_ = (): Schema<undefined> => make({ kind: "undefined", run: runUndefined })
export { null_ as null, undefined_ as undefined }

/** An ISO date-time string on the wire, a valid `Date` once decoded. */
const runDate: Run = (value, context) => {
  if (context.mode === "decode") {
    if (typeof value !== "string") return mismatch(context, value, kinds.string)
    const output = isDateTime(value) ? new Date(value) : undefined
    // A leap second passes the format but has no Date value.
    return output === undefined || Number.isNaN(output.getTime()) ? checkIssue(context, "isoDateTime") : output
  }
  if (!(value instanceof Date)) return mismatch(context, value, kinds.date)
  if (Number.isNaN(value.getTime())) return checkIssue(context, "isoDateTime")
  return context.mode === "encode" ? value.toISOString() : value
}

/** An RFC 3339 date-time string on the wire, a `Date` once decoded. Encodes with `toISOString()`. */
export const date = (): Schema<Date, string> => {
  phrase("isoDateTime", isoDateTimeWording)
  return make({ kind: "date", run: runDate })
}

/** JSON text on the wire, decoded through `inner`. */
const json_ =
  (inner: Node): Run =>
  (value, context) => {
    if (context.mode !== "decode") {
      const output = inner.run(value, context)
      return output === Fail || context.mode === "is" ? output : JSON.stringify(output)
    }
    if (typeof value !== "string") return mismatch(context, value, kinds.string)
    let parsed: unknown
    try {
      parsed = JSON.parse(value)
    } catch {
      return checkIssue(context, "json")
    }
    return inner.run(parsed, context)
  }

/** JSON text on the wire, decoded through `schema`. Invalid JSON reports `Check { check: "json" }`. */
export const json = <S extends Any>(schema: S): Schema<Type<S>, string> => {
  phrase("json", jsonWording)
  const inner = schema[NodeId]
  return make({ kind: "json", inner, run: json_(inner) })
}

/** Any value, unchecked. */
export const unknown = (): Schema => make({ kind: "unknown", run: runUnknown })

/** Report `null` among the expected kinds when the inner schema rejects the value's kind. */
const nullable_ =
  (inner: Node): Run =>
  (value, context) => {
    if (value === null) return value
    const before = context.issues.length
    const output = inner.run(value, context)
    if (output !== Fail) return output
    const depth = context.path.length
    for (let index = before; index < context.issues.length; index++) {
      const issue = context.issues[index]!
      if (issue._tag === "Mismatch" && issue.path.length === depth) {
        context.issues[index] = { ...issue, expected: [...issue.expected, "null"] }
      }
    }
    return Fail
  }

/** The schema's value, or `null`. */
export const nullable = <S extends Any>(schema: S): Schema<Type<S> | null, Encoded<S> | null> => {
  const inner = schema[NodeId]
  return make({
    kind: "nullable",
    inner,
    run: nullable_(inner),
  })
}

const array_ =
  (item: Node): Run =>
  (value, context) => {
    if (!Array.isArray(value)) return mismatch(context, value, kinds.array)
    const build = context.mode !== "is"
    const output: Array<unknown> = build ? Array.from({ length: value.length }) : []
    let failed = false
    for (let index = 0; index < value.length; index++) {
      context.path.push(index)
      const result = item.run(value[index], context)
      context.path.pop()
      if (result === Fail) failed = true
      else if (build) output[index] = result
    }
    if (failed) return Fail
    return build ? output : value
  }

/** An array whose items all match `item`. */
export const array = <S extends Any>(schema: S): Schema<ReadonlyArray<Type<S>>, ReadonlyArray<Encoded<S>>> => {
  const item = schema[NodeId]
  return make({ kind: "array", item, run: array_(item) })
}

/** Keys that would reach `Object.prototype` when copied onto a plain object. */
const unsafe: ReadonlySet<string> = new Set(["__proto__", "prototype", "constructor"])

const record_ =
  (node: { readonly key: Node; readonly value: Node }): Run =>
  (value, context) => {
    if (!isRecord(value)) return mismatch(context, value, kinds.object)
    const build = context.mode !== "is"
    const output: Record<string, unknown> = {}
    let failed = false
    for (const key of Object.keys(value)) {
      if (unsafe.has(key)) continue
      context.path.push(key)
      const decodedKey = node.key.run(key, context)
      const result = node.value.run(value[key], context)
      context.path.pop()
      if (decodedKey === Fail || result === Fail) failed = true
      // oxlint-disable-next-line no-unsafe-type-assertion -- record keys are string schemas, enforced by Schema.record().
      else if (build) output[decodedKey as string] = result
    }
    if (failed) return Fail
    return build ? output : value
  }

/** Literal or branded keys make every key optional: a record never proves that all of them are present. */
type RecordOf<K extends PropertyKey, V> = string extends K ? Readonly<Record<K, V>> : Readonly<Partial<Record<K, V>>>

/**
 * An object with string keys matching `key` and values matching `value`.
 * Keys that reach `Object.prototype` (`__proto__`, `prototype`, `constructor`) are skipped.
 */
export const record = <K extends Schema<string, string>, V extends Any>(
  key: K,
  value: V,
): Schema<RecordOf<Type<K>, Type<V>>, RecordOf<Encoded<K>, Encoded<V>>> => {
  const node = { key: key[NodeId], value: value[NodeId] }
  return make({ kind: "record", ...node, run: record_(node) })
}

/**
 * Add steps to a schema: checks, transforms, brands and annotations, applied
 * in order when decoding and in reverse when encoding.
 */
export function pipe<T, E, A1>(schema: Schema<T, E>, s1: Step<T, A1>): Schema<A1, E>
export function pipe<T, E, A1, A2>(schema: Schema<T, E>, s1: Step<T, A1>, s2: Step<A1, A2>): Schema<A2, E>
export function pipe<T, E, A1, A2, A3>(
  schema: Schema<T, E>,
  s1: Step<T, A1>,
  s2: Step<A1, A2>,
  s3: Step<A2, A3>,
): Schema<A3, E>
export function pipe<T, E, A1, A2, A3, A4>(
  schema: Schema<T, E>,
  s1: Step<T, A1>,
  s2: Step<A1, A2>,
  s3: Step<A2, A3>,
  s4: Step<A3, A4>,
): Schema<A4, E>
export function pipe<T, E, A1, A2, A3, A4, A5>(
  schema: Schema<T, E>,
  s1: Step<T, A1>,
  s2: Step<A1, A2>,
  s3: Step<A2, A3>,
  s4: Step<A3, A4>,
  s5: Step<A4, A5>,
): Schema<A5, E>
export function pipe<T, E, A1, A2, A3, A4, A5, A6>(
  schema: Schema<T, E>,
  s1: Step<T, A1>,
  s2: Step<A1, A2>,
  s3: Step<A2, A3>,
  s4: Step<A3, A4>,
  s5: Step<A4, A5>,
  s6: Step<A5, A6>,
): Schema<A6, E>
export function pipe<T, E, A1, A2, A3, A4, A5, A6, A7>(
  schema: Schema<T, E>,
  s1: Step<T, A1>,
  s2: Step<A1, A2>,
  s3: Step<A2, A3>,
  s4: Step<A3, A4>,
  s5: Step<A4, A5>,
  s6: Step<A5, A6>,
  s7: Step<A6, A7>,
): Schema<A7, E>
export function pipe<T, E, A1, A2, A3, A4, A5, A6, A7, A8>(
  schema: Schema<T, E>,
  s1: Step<T, A1>,
  s2: Step<A1, A2>,
  s3: Step<A2, A3>,
  s4: Step<A3, A4>,
  s5: Step<A4, A5>,
  s6: Step<A5, A6>,
  s7: Step<A6, A7>,
  s8: Step<A7, A8>,
): Schema<A8, E>
export function pipe<T, E, A1, A2, A3, A4, A5, A6, A7, A8, A9>(
  schema: Schema<T, E>,
  s1: Step<T, A1>,
  s2: Step<A1, A2>,
  s3: Step<A2, A3>,
  s4: Step<A3, A4>,
  s5: Step<A4, A5>,
  s6: Step<A5, A6>,
  s7: Step<A6, A7>,
  s8: Step<A7, A8>,
  s9: Step<A8, A9>,
): Schema<A9, E>
export function pipe<T, E, A1, A2, A3, A4, A5, A6, A7, A8, A9, A10>(
  schema: Schema<T, E>,
  s1: Step<T, A1>,
  s2: Step<A1, A2>,
  s3: Step<A2, A3>,
  s4: Step<A3, A4>,
  s5: Step<A4, A5>,
  s6: Step<A5, A6>,
  s7: Step<A6, A7>,
  s8: Step<A7, A8>,
  s9: Step<A8, A9>,
  s10: Step<A9, A10>,
): Schema<A10, E>
export function pipe<T, E, A1, A2, A3, A4, A5, A6, A7, A8, A9, A10, A11>(
  schema: Schema<T, E>,
  s1: Step<T, A1>,
  s2: Step<A1, A2>,
  s3: Step<A2, A3>,
  s4: Step<A3, A4>,
  s5: Step<A4, A5>,
  s6: Step<A5, A6>,
  s7: Step<A6, A7>,
  s8: Step<A7, A8>,
  s9: Step<A8, A9>,
  s10: Step<A9, A10>,
  s11: Step<A10, A11>,
): Schema<A11, E>
export function pipe<T, E, A1, A2, A3, A4, A5, A6, A7, A8, A9, A10, A11, A12>(
  schema: Schema<T, E>,
  s1: Step<T, A1>,
  s2: Step<A1, A2>,
  s3: Step<A2, A3>,
  s4: Step<A3, A4>,
  s5: Step<A4, A5>,
  s6: Step<A5, A6>,
  s7: Step<A6, A7>,
  s8: Step<A7, A8>,
  s9: Step<A8, A9>,
  s10: Step<A9, A10>,
  s11: Step<A10, A11>,
  s12: Step<A11, A12>,
): Schema<A12, E>
export function pipe(schema: Any, ...steps: ReadonlyArray<Step<never, unknown>>): Schema<unknown, unknown> {
  const added: ReadonlyArray<StepNode> = steps.map((item) => item[StepId])
  const node = schema[NodeId]
  const shape =
    node.kind === "pipe" ? { base: node.base, steps: [...node.steps, ...added] } : { base: node, steps: added }
  return make({ kind: "pipe", ...shape, run: pipe_(shape) })
}

type PipeShape = { readonly base: Node; readonly steps: ReadonlyArray<StepNode> }

function step(node: StepNode, value: unknown, context: Context): void {
  if (node.kind === "transform" || node.kind === "brand" || node.kind === "meta") return
  // oxlint-disable-next-line no-unsafe-type-assertion -- the pipe's types prove each step receives its input type.
  if (node.test(value as never)) return
  const path = [...context.path]
  context.issues.push(
    node.kind === "custom"
      ? { _tag: "Custom", path, name: node.name }
      : // oxlint-disable-next-line no-unsafe-type-assertion -- check and params come from the same CheckNode variant.
        ({ _tag: "Check", path, check: node.check, params: node.params } as Issue),
  )
}

/**
 * Decoding runs the base, then the steps in order: checks keep running after a
 * failure and a transform stops the pipe. `is` stops at the first transform,
 * since it never converts the value it was given. Encoding runs the steps in
 * reverse, then the base; checks after the last transform validate the typed value.
 */
const pipe_ =
  ({ base, steps }: PipeShape): Run =>
  (value, context) => {
    const before = context.issues.length
    if (context.mode === "encode") {
      let current = value
      for (let index = steps.length - 1; index >= 0; index--) {
        const item = steps[index]!
        if (item.kind !== "transform") step(item, current, context)
        else if (context.issues.length > before) return Fail
        // oxlint-disable-next-line no-unsafe-type-assertion -- the pipe's types prove the transform's output type.
        else current = item.encode(current as never)
      }
      return context.issues.length > before ? Fail : base.run(current, context)
    }
    let current = base.run(value, context)
    if (current === Fail) return Fail
    for (const item of steps) {
      if (item.kind !== "transform") step(item, current, context)
      else if (context.issues.length > before) return Fail
      else if (context.mode === "is") return value
      // oxlint-disable-next-line no-unsafe-type-assertion -- the pipe's types prove the transform's input type.
      else current = item.decode(current as never)
    }
    return context.issues.length > before ? Fail : current
  }

/**
 * Decode an unknown wire value. Fails with `Schema.Error` listing every issue.
 *
 * - `Schema.decode(schema, input)` decodes once.
 * - `Schema.decode(schema)` returns a reusable decoder.
 */
export function decode<S extends Any>(schema: S): (input: unknown) => Result<Type<S>, SchemaError>
export function decode<S extends Any>(schema: S, input: unknown): Result<Type<S>, SchemaError>
export function decode(...args: [schema: Any] | [schema: Any, input: unknown]): unknown {
  const once = runner(args[0][NodeId], "decode")
  return args.length === 1 ? once : once(args[1])
}

/**
 * Encode a typed value into its wire form. The value is validated with the
 * same checks first, so a value built with a cast cannot reach the wire.
 *
 * - `Schema.encode(schema, value)` encodes once.
 * - `Schema.encode(schema)` returns a reusable encoder.
 */
export function encode<S extends Any>(schema: S): (value: Type<S>) => Result<Encoded<S>, SchemaError>
export function encode<S extends Any>(schema: S, value: Type<S>): Result<Encoded<S>, SchemaError>
export function encode(...args: [schema: Any] | [schema: Any, value: unknown]): unknown {
  const once = runner(args[0][NodeId], "encode")
  return args.length === 1 ? once : once(args[1])
}

/** Accept only schemas whose decoded type is their encoded type, since guards never run transforms. */
type Proof<S extends Any> = [Type<S>] extends [Encoded<S>]
  ? unknown
  : { readonly "~proof": "Schema.is() and Schema.refine() need a schema whose decoded type is its encoded type" }

const test = (node: Node, value: unknown) => execute(node, value, "is").ok

/**
 * A type guard: the value already has the schema's decoded shape.
 *
 * - `Schema.is(schema, value)` checks once.
 * - `Schema.is(schema)` returns a reusable guard.
 */
export function is<S extends Any>(schema: S & Proof<S>): (value: unknown) => value is Type<S>
export function is<S extends Any>(schema: S & Proof<S>, value: unknown): value is Type<S>
export function is(...args: [schema: Any] | [schema: Any, value: unknown]) {
  const node = args[0][NodeId]
  return args.length === 1 ? (value: unknown) => test(node, value) : test(node, args[1])
}

/**
 * A guard that keeps the value's existing shape: the narrowed type is
 * `Base & Type<typeof schema>`, which survives higher-order APIs such as
 * `items.filter(Schema.refine(schema))`.
 */
export function refine<S extends Any>(schema: S & Proof<S>): <Base>(value: Base) => value is Refined<Base, S>
export function refine<S extends Any, Base>(schema: S & Proof<S>, value: Base): value is Refined<Base, S>
export function refine(...args: [schema: Any] | [schema: Any, value: unknown]) {
  const node = args[0][NodeId]
  return args.length === 1 ? (value: unknown) => test(node, value) : test(node, args[1])
}

/** A `Data.TaggedError` class: it carries its tag and builds instances from a payload. */
type ErrorClass = (abstract new (...args: never) => { readonly _tag: string }) & { readonly _tag: string }
type Payload<C> = C extends abstract new (...args: infer A) => unknown
  ? A extends readonly [infer D]
    ? D
    : object
  : never
type PayloadCheck<C, F extends Fields> = [ObjectType<F>] extends [Payload<C>]
  ? unknown
  : { readonly "~payload": "Schema.error() fields must decode to the error's payload" }

/**
 * A schema for a `Data.TaggedError` class. The wire form is the tagged
 * payload, `{ _tag, ...fields }`; decoding builds an instance, so the decoded
 * error can be yielded in `Fx.gen` and matched by tag.
 *
 * @example
 * ```ts
 * class FolderNotFound extends Data.TaggedError("FolderNotFound")<{ readonly folderId: string }> {}
 * const FolderNotFoundSchema = Schema.error(FolderNotFound, { folderId: Schema.string() })
 * Schema.decode(FolderNotFoundSchema, { _tag: "FolderNotFound", folderId: "folder_1" })
 * // => Ok(FolderNotFound { folderId: "folder_1" })
 * ```
 */
export function error<const C extends ErrorClass, const F extends Fields>(
  error: C,
  fields: F & PayloadCheck<C, F> & { readonly _tag?: never },
): Schema<InstanceType<C>, Prettify<ObjectEncoded<F> & { readonly _tag: C["_tag"] }>>
export function error(error: ErrorClass, fields: Fields): Any {
  const tag = error._tag
  const keys = Object.keys(fields)
  // oxlint-disable-next-line no-unsafe-type-assertion -- a TaggedError class builds an instance from its payload.
  const build = error as unknown as new (payload: object) => object
  const base: Schema<Readonly<Record<string, unknown>>> = object({ ...fields, _tag: literal(tag) })
  return pipe(
    base,
    transform<Readonly<Record<string, unknown>>, object>({
      decode: (wire) => {
        const { _tag: _, ...payload } = wire
        return new build(payload)
      },
      encode: (value) => ({
        _tag: tag,
        ...Object.fromEntries(keys.map((key) => [key, Reflect.get(value, key)])),
      }),
    }),
  )
}
