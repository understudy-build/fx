import type { Issue, Literal } from "./schema.issue.ts"
import { make } from "./schema.make.ts"
import { Fail, isRecord, kinds, mismatch, NodeId, none } from "./schema.node.ts"
import type { Discriminator, FieldNode, Node, ObjectNode, Run } from "./schema.node.ts"
import type { Any, Encoded, Schema, Type } from "./schema.types.ts"

const converts = (node: Extract<Node, { kind: "pipe" }>) => node.steps.some((step) => step.kind === "transform")

/** The object behind a variant, when its keys are the same on both sides. */
function shape(node: Node): ObjectNode | undefined {
  if (node.kind === "object") return node
  if (node.kind === "struct" || node.kind === "tagged") return node.inner
  if (node.kind === "pipe" && !converts(node)) return shape(node.base)
  return undefined
}

function literals(field: FieldNode | undefined): ReadonlyArray<Literal> | undefined {
  if (field?.presence !== "required") return undefined
  let node = field.node
  while (node.kind === "pipe" && !converts(node)) node = node.base
  return node.kind === "literal" ? node.values : undefined
}

/** Find a required literal key that every variant declares with distinct values. `_tag` is tried first. */
function discriminate(variants: ReadonlyArray<Node>): Discriminator | undefined {
  const shapes = variants.map(shape)
  if (!shapes.every((item) => item !== undefined)) return undefined
  const candidates = new Set(["_tag", ...Object.keys(shapes[0]!.fields)])
  for (const name of candidates) {
    const lookup = new Map<Literal, number>()
    const distinct = shapes.every((item, index) => {
      const values = literals(item.fields[name])
      if (values === undefined || values.some((value) => lookup.has(value))) return false
      for (const value of values) lookup.set(value, index)
      return true
    })
    if (distinct) return { name, literals: [...lookup.keys()], variants: lookup }
  }
  return undefined
}

/**
 * One of the given schemas.
 *
 * When every variant is an object with a literal key holding distinct values
 * (such as `_tag` on `Schema.tagged` variants), decoding dispatches on that key
 * and reports the matched variant's issues. Otherwise variants are tried in
 * order, the first match wins, and a value no variant accepts reports a
 * `Union` issue listing each variant's issues.
 */
export function union<const S extends readonly [Any, Any, ...Array<Any>]>(
  ...variants: S
): Schema<Type<S[number]>, Encoded<S[number]>> {
  const nodes = variants.map((variant) => variant[NodeId])
  const key = discriminate(nodes)
  const run = key === undefined ? ordered(nodes) : dispatch(nodes, key)
  return make({ kind: "union", variants: nodes, key, run })
}

/** Run the variant whose literal key matches. */
const dispatch =
  (variants: ReadonlyArray<Node>, key: Discriminator): Run =>
  (value, context) => {
    if (!isRecord(value)) return mismatch(context, value, kinds.object)
    const literal = value[key.name]
    // oxlint-disable-next-line no-unsafe-type-assertion -- Map.get() is the membership test itself.
    const index = key.variants.get(literal as Literal)
    if (index !== undefined) return variants[index]!.run(value, context)
    context.path.push(key.name)
    if (literal === undefined && !Object.hasOwn(value, key.name)) {
      context.issues.push({ _tag: "Missing", path: [...context.path] })
    } else mismatch(context, literal, none, key.literals)
    context.path.pop()
    return Fail
  }

/**
 * Try variants in order; the first match wins. When every variant rejects the
 * value's kind, report one merged `Mismatch` instead of a `Union` issue.
 */
const ordered =
  (variants: ReadonlyArray<Node>): Run =>
  (value, context) => {
    const attempts: Array<ReadonlyArray<Issue>> = []
    for (const variant of variants) {
      const issues: Array<Issue> = []
      const output = variant.run(value, { mode: context.mode, issues, path: context.path })
      if (output !== Fail) return output
      attempts.push(issues)
    }
    const depth = context.path.length
    const mismatches = attempts.map((issues) =>
      issues.length === 1 && issues[0]!._tag === "Mismatch" && issues[0].path.length === depth ? issues[0] : undefined,
    )
    if (mismatches.every((issue) => issue !== undefined)) {
      const expected = [...new Set(mismatches.flatMap((issue) => issue.expected))]
      const literals = [...new Set(mismatches.flatMap((issue) => issue.literals))]
      return mismatch(context, value, expected, literals)
    }
    context.issues.push({ _tag: "Union", path: [...context.path], variants: attempts })
    return Fail
  }
