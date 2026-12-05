import { jsonSchema } from "../schema/schema.json-schema.ts"
import type { Any } from "../schema/schema.types.ts"
import type { Endpoint } from "./api.endpoint.ts"
import { statusOf } from "./api.endpoint.ts"
import { names } from "./server.route.ts"

/* oxlint-disable no-unsafe-type-assertion -- JSON Schema objects from the converter are untyped records. */

type Json = Readonly<Record<string, unknown>>
export type Info = { readonly title: string; readonly version: string; readonly [key: string]: unknown }
export type Options = {
  readonly info: Info
  readonly servers?: ReadonlyArray<{ readonly url: string; readonly description?: string }>
}
export type Operation = {
  readonly operationId?: string
  readonly parameters?: ReadonlyArray<Json>
  readonly requestBody?: { readonly required: true; readonly content: Readonly<Record<string, Json>> }
  readonly responses: Readonly<Record<string, Json>>
}
export type Document = {
  readonly openapi: "3.1.0"
  readonly info: Info
  readonly servers?: Options["servers"]
  readonly paths: Readonly<Record<string, Readonly<Record<string, Operation>>>>
}

const description = "Default Response"
/** The default body of every built-in failure. */
const failureBody: Json = {
  type: "object",
  properties: { message: { type: "string" }, part: { type: "string" }, issues: { type: "array" } },
  required: ["message"],
}

/** Drop keywords an OpenAPI schema object does not carry. */
function clean(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(clean)
  if (typeof value !== "object" || value === null) return value
  const result: Record<string, unknown> = {}
  for (const [key, field] of Object.entries(value)) if (key !== "$schema" && key !== "$id") result[key] = clean(field)
  return result
}

/** The wire side of a schema, the side both requests and responses carry. */
const convert = (schema: Any): Json => clean(jsonSchema(schema)) as Json

const content = (schema: Json): Readonly<Record<string, Json>> => ({ "application/json": { schema } })

const places = [
  ["params", "path"],
  ["query", "query"],
  ["headers", "header"],
] as const

/** One parameter per property of an object schema; path params are always required. */
function parameters(endpoint: Endpoint): ReadonlyArray<Json> {
  const found: Json[] = []
  for (const [part, place] of places) {
    const schema = endpoint.spec[part]
    if (schema === undefined) {
      if (part === "params")
        for (const name of names(endpoint.path))
          found.push({ name, in: "path", required: true, schema: { type: "string" } })
      continue
    }
    const converted = convert(schema)
    const properties = (converted["properties"] ?? {}) as Readonly<Record<string, Json>>
    const required = Array.isArray(converted["required"]) ? (converted["required"] as ReadonlyArray<unknown>) : []
    for (const [name, property] of Object.entries(properties)) {
      const { description: text, ...rest } = property
      found.push({
        name,
        in: place,
        required: place === "path" || required.includes(name),
        schema: rest,
        ...(typeof text === "string" ? { description: text } : {}),
      })
    }
  }
  return found
}

function responses(endpoint: Endpoint): Readonly<Record<string, Json>> {
  const { spec } = endpoint
  const result: Record<string, Json> = {}
  const success = String(statusOf(spec))
  result[success] =
    spec.success === undefined ? { description } : { description, content: content(convert(spec.success)) }
  const byStatus = new Map<string, Json[]>()
  const decodes = spec.params ?? spec.query ?? spec.headers ?? spec.body
  // A listed error may share a built-in status, so both bodies are documented there.
  if (decodes !== undefined) byStatus.set("400", [failureBody])
  if (spec.body !== undefined) for (const code of ["413", "415"]) byStatus.set(code, [failureBody])
  for (const failure of Object.values(spec.errors ?? {})) {
    const code = String(failure.status)
    byStatus.set(code, [...(byStatus.get(code) ?? []), convert(failure.schema)])
  }
  for (const [code, schemas] of byStatus)
    result[code] = { description, content: content(schemas.length === 1 ? (schemas[0] ?? {}) : { anyOf: schemas }) }
  return result
}

function operation(endpoint: Endpoint): Operation {
  const found = parameters(endpoint)
  const { body, operationId } = endpoint.spec
  return {
    ...(operationId === undefined ? {} : { operationId }),
    ...(found.length === 0 ? {} : { parameters: found }),
    ...(body === undefined ? {} : { requestBody: { required: true, content: content(convert(body)) } }),
    responses: responses(endpoint),
  }
}

/**
 * Build an OpenAPI 3.1 document from endpoint contracts. Each schema's wire
 * side goes through `Schema.jsonSchema`; listed errors document their
 * statuses, and decoding parts documents 400, plus 413 and 415 for bodies.
 *
 * @example
 * ```ts
 * const document = Api.openapi([getFolder, createFolder], { info: { title: "Planner API", version: "1.0.0" } })
 * ```
 */
export function openapi(endpoints: ReadonlyArray<Endpoint>, options: Options): Document {
  const paths: Record<string, Record<string, Operation>> = {}
  for (const endpoint of endpoints) {
    const path = endpoint.path.replaceAll(/:([A-Za-z_$][\w$]*)/gu, "{$1}")
    const methods = paths[path] ?? {}
    const method = endpoint.method.toLowerCase()
    if (method in methods) throw new TypeError(`Endpoint is declared twice: ${endpoint.method} ${endpoint.path}`)
    methods[method] = operation(endpoint)
    paths[path] = methods
  }
  return {
    openapi: "3.1.0",
    info: options.info,
    ...(options.servers === undefined ? {} : { servers: options.servers }),
    paths,
  }
}
