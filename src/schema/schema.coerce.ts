import type { Literal } from "./schema.issue.ts"
import { NodeId } from "./schema.node.ts"
import type { Node } from "./schema.node.ts"
import type { Any } from "./schema.types.ts"

/** The scalar kinds a node accepts on the wire. */
type Accepts = { readonly string: boolean; readonly number: boolean; readonly boolean: boolean }

const nothing: Accepts = { string: false, number: false, boolean: false }

const literalAccepts = (values: ReadonlyArray<Literal>): Accepts => ({
  string: values.some((value) => typeof value === "string"),
  number: values.some((value) => typeof value === "number"),
  boolean: values.some((value) => typeof value === "boolean"),
})

function accepts(node: Node): Accepts {
  switch (node.kind) {
    case "string":
    case "date":
    case "json":
    case "unknown":
      return { string: true, number: false, boolean: false }
    case "number":
      return { string: false, number: true, boolean: false }
    case "boolean":
      return { string: false, number: false, boolean: true }
    case "literal":
      return literalAccepts(node.values)
    case "nullable":
      return accepts(node.inner)
    case "pipe":
      return accepts(node.base)
    case "union":
      return node.variants.map(accepts).reduce((a, b) => ({
        string: a.string || b.string,
        number: a.number || b.number,
        boolean: a.boolean || b.boolean,
      }))
    case "null":
    case "undefined":
    case "array":
    case "record":
    case "object":
    case "struct":
    case "tagged":
      return nothing
  }
}

/** The JSON number grammar: no blanks, hex, leading zeros or bare dots. */
const numeric = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[Ee][+-]?\d+)?$/u

function scalar(kinds: Accepts, value: string): unknown {
  if (kinds.string) return value
  if (kinds.number && numeric.test(value)) {
    const number = Number(value)
    if (Number.isFinite(number)) return number
  }
  if (kinds.boolean && (value === "true" || value === "false")) return value === "true"
  return value
}

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === "object" && value !== null && !Array.isArray(value)

function fields(node: Extract<Node, { kind: "object" }>, value: Readonly<Record<string, unknown>>) {
  const output: Record<string, unknown> = { ...value }
  for (const [key, field] of Object.entries(node.fields)) {
    if (Object.hasOwn(value, key)) output[key] = walk(field.node, value[key])
  }
  return output
}

function walk(node: Node, value: unknown): unknown {
  switch (node.kind) {
    case "array":
      if (value === undefined) return value
      return Array.isArray(value) ? value.map((item: unknown) => walk(node.item, item)) : [walk(node.item, value)]
    case "object":
      return isRecord(value) ? fields(node, value) : value
    case "struct":
    case "tagged":
      return isRecord(value) ? fields(node.inner, value) : value
    case "record":
      return isRecord(value)
        ? Object.fromEntries(Object.entries(value).map(([key, item]) => [key, walk(node.value, item)]))
        : value
    case "nullable":
      return value === null ? value : walk(node.inner, value)
    case "pipe":
      return walk(node.base, value)
    case "union": {
      if (node.key !== undefined && isRecord(value)) {
        const raw = value[node.key.name]
        const literal = typeof raw === "string" ? scalar(literalAccepts(node.key.literals), raw) : raw
        // oxlint-disable-next-line no-unsafe-type-assertion -- Map.get() is the membership test itself.
        const index = node.key.variants.get(literal as Literal)
        return index === undefined ? value : walk(node.variants[index]!, value)
      }
      return typeof value === "string" ? scalar(accepts(node), value) : value
    }
    case "string":
    case "number":
    case "boolean":
    case "null":
    case "undefined":
    case "unknown":
    case "literal":
    case "date":
    case "json":
      return typeof value === "string" ? scalar(accepts(node), value) : value
  }
}

/**
 * Convert string-encoded wire values (query strings, path parameters,
 * headers) into the numbers and booleans the schema expects, before `decode`.
 *
 * - A string converts only where the schema accepts a number or boolean and
 *   no string: in a `string | number` union, `"3"` stays a string.
 * - Numbers follow the JSON number grammar, so `""`, `" 1"` and `"0x10"` stay strings.
 * - Booleans accept only `"true"` and `"false"`.
 * - A single value is wrapped in an array where the schema expects one, for repeated query keys.
 *
 * `coerce` never fails: it returns what it could convert, and `decode`
 * reports everything else.
 *
 * - `Schema.coerce(schema, raw)` converts once.
 * - `Schema.coerce(schema)` returns a reusable converter.
 */
export function coerce(schema: Any): (raw: unknown) => unknown
export function coerce(schema: Any, raw: unknown): unknown
export function coerce(...args: [schema: Any] | [schema: Any, raw: unknown]): unknown {
  const node = args[0][NodeId]
  return args.length === 1 ? (raw: unknown) => walk(node, raw) : walk(node, args[1])
}
