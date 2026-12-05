import type { StandardSchemaV1 } from "@standard-schema/spec"

import { err, ok } from "../result/result.ts"
import type { Result } from "../result/result.types.ts"
import { SchemaError } from "./schema.error.ts"
import type { Issue } from "./schema.issue.ts"
import { describe } from "./schema.issue.ts"
import { Fail, NodeId } from "./schema.node.ts"
import type { Mode, Node } from "./schema.node.ts"
import type { Schema } from "./schema.types.ts"

type Run = { readonly ok: true; readonly value: unknown } | { readonly ok: false; readonly issues: Array<Issue> }

export function execute(node: Node, value: unknown, mode: Mode): Run {
  const issues: Array<Issue> = []
  const output = node.run(value, { mode, issues, path: [] })
  return output === Fail ? { ok: false, issues } : { ok: true, value: output }
}

/** Build a schema around its node, with a Standard Schema `validate` that decodes. */
export function make<T, E>(node: Node): Schema<T, E> {
  const standard: StandardSchemaV1.Props<E, T> = {
    version: 1,
    vendor: "@understudy-build/fx",
    validate(value) {
      const result = execute(node, value, "decode")
      return result.ok
        ? // oxlint-disable-next-line no-unsafe-type-assertion -- the node decodes to T by construction.
          { value: result.value as T }
        : { issues: result.issues.map((issue) => ({ message: describe(issue), path: issue.path })) }
    },
  }
  return { [NodeId]: node, "~standard": standard }
}

/** Run a node in one direction and wrap the outcome in a `Result`. */
export const runner =
  (node: Node, mode: "decode" | "encode") =>
  (value: unknown): Result<unknown, SchemaError> => {
    const result = execute(node, value, mode)
    return result.ok ? ok(result.value) : err(new SchemaError({ issues: result.issues }))
  }
