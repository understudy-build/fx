import { execute } from "./schema.make.ts"
import { NodeId } from "./schema.node.ts"
import type { CheckNode, FieldNode, Node, ObjectNode, StepNode } from "./schema.node.ts"
import type { Any } from "./schema.types.ts"

/** A JSON Schema 2020-12 document, as OpenAPI 3.1 embeds it. */
export type JsonSchema = { readonly [keyword: string]: unknown }

type Draft = Record<string, unknown>

const formats = {
  email: "email",
  url: "uri",
  uuid: "uuid",
  isoDate: "date",
  isoDateTime: "date-time",
} as const

function field(node: FieldNode): Draft {
  const schema = walk(node.node)
  if (node.presence !== "defaulted") return schema
  // The default is a decoded value; document its wire form, or nothing if it does not encode.
  const encoded = execute(node.node, node.default(), "encode")
  return encoded.ok ? { ...schema, default: encoded.value } : schema
}

function object(node: ObjectNode): Draft {
  const properties: Record<string, Draft> = {}
  const required: Array<string> = []
  for (const [key, item] of Object.entries(node.fields)) {
    properties[key] = field(item)
    if (item.presence === "required") required.push(key)
  }
  return {
    type: "object",
    properties,
    ...(required.length > 0 && { required }),
    ...(node.unknown === "reject" && { additionalProperties: false }),
  }
}

const list = (value: unknown): ReadonlyArray<unknown> => (Array.isArray(value) ? value : [])

function nullable(inner: Draft): Draft {
  if ("const" in inner) {
    const { const: value, ...rest } = inner
    return { ...rest, enum: [value, null] }
  }
  if (Array.isArray(inner["enum"])) return { ...inner, enum: [...list(inner["enum"]), null] }
  if (typeof inner["type"] === "string") return { ...inner, type: [inner["type"], "null"] }
  return { anyOf: [inner, { type: "null" }] }
}

function check(schema: Draft, node: CheckNode): void {
  const items = schema["type"] === "array"
  const tighten = (keyword: string, value: number, pick: (a: number, b: number) => number) => {
    const current = schema[keyword]
    schema[keyword] = typeof current === "number" ? pick(current, value) : value
  }
  switch (node.check) {
    case "minLength":
      tighten(items ? "minItems" : "minLength", node.params.min, Math.max)
      break
    case "maxLength":
      tighten(items ? "maxItems" : "maxLength", node.params.max, Math.min)
      break
    case "length":
      tighten(items ? "minItems" : "minLength", node.params.length, Math.max)
      tighten(items ? "maxItems" : "maxLength", node.params.length, Math.min)
      break
    case "pattern":
      if (typeof schema["pattern"] === "string") {
        schema["allOf"] = [...list(schema["allOf"]), { pattern: node.params.source }]
      } else schema["pattern"] = node.params.source
      break
    case "min":
      tighten("minimum", node.params.min, Math.max)
      break
    case "max":
      tighten("maximum", node.params.max, Math.min)
      break
    case "integer":
      if (schema["type"] === "number") schema["type"] = "integer"
      break
    case "json":
      break
    case "email":
    case "url":
    case "uuid":
    case "isoDate":
    case "isoDateTime":
      schema["format"] = formats[node.check]
  }
}

/**
 * Apply steps until the first transform: later checks describe the decoded
 * value, not the wire. Titles and descriptions apply anywhere.
 */
function pipe(base: Node, steps: ReadonlyArray<StepNode>): Draft {
  const schema = walk(base)
  let wire = true
  for (const step of steps) {
    if (step.kind === "transform") wire = false
    else if (step.kind === "meta") {
      const { title, description, examples } = step.meta
      if (title !== undefined) schema["title"] = title
      if (description !== undefined) schema["description"] = description
      if (examples !== undefined && wire) schema["examples"] = examples
    } else if (step.kind === "check" && wire) check(schema, step)
  }
  return schema
}

function walk(node: Node): Draft {
  switch (node.kind) {
    case "string":
    case "number":
    case "boolean":
    case "null":
      return { type: node.kind }
    case "undefined":
      // JSON has no undefined: no wire value matches.
      return { not: {} }
    case "unknown":
      return {}
    case "literal":
      return node.values.length === 1 ? { const: node.values[0] } : { enum: [...node.values] }
    case "nullable":
      return nullable(walk(node.inner))
    case "array":
      return { type: "array", items: walk(node.item) }
    case "record": {
      const key = walk(node.key)
      const plain = Object.keys(key).length === 1 && key["type"] === "string"
      return { type: "object", additionalProperties: walk(node.value), ...(!plain && { propertyNames: key }) }
    }
    case "object":
      return object(node)
    case "struct":
    case "tagged":
      return object(node.inner)
    case "pipe":
      return pipe(node.base, node.steps)
    case "date":
      return { type: "string", format: "date-time" }
    case "json":
      return { type: "string", contentMediaType: "application/json", contentSchema: walk(node.inner) }
    case "union":
      return { anyOf: node.variants.map(walk) }
  }
}

/**
 * Describe the wire (`Encoded`) side of a schema as JSON Schema 2020-12, the
 * dialect OpenAPI 3.1 uses. Brands, transforms and custom checks emit nothing;
 * `Schema.meta` adds `title`, `description` and `examples`.
 */
export function jsonSchema(schema: Any): JsonSchema {
  return walk(schema[NodeId])
}
