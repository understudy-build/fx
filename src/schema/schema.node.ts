import type { Checks, Issue, Kind, Literal } from "./schema.issue.ts"
import { kindOf } from "./schema.issue.ts"

/**
 * The internal schema tree. Each node carries its own `run`, defined next to
 * its builder, so a bundle keeps only the runners of the schemas it builds.
 * `jsonSchema` and `coerce` switch on `kind`. Nothing here is exported from
 * the package.
 */
export type Node = Shape & { readonly run: Run }

/** Decode, encode or check `value` in `context`; returns `Fail` after recording issues. */
export type Run = (value: unknown, context: Context) => unknown

type Shape =
  | { readonly kind: "string" }
  | { readonly kind: "number" }
  | { readonly kind: "boolean" }
  | { readonly kind: "null" }
  | { readonly kind: "undefined" }
  | { readonly kind: "unknown" }
  | { readonly kind: "literal"; readonly values: ReadonlyArray<Literal> }
  | { readonly kind: "nullable"; readonly inner: Node }
  | { readonly kind: "array"; readonly item: Node }
  | { readonly kind: "record"; readonly key: Node; readonly value: Node }
  | ObjectNode
  | { readonly kind: "pipe"; readonly base: Node; readonly steps: ReadonlyArray<StepNode> }
  | { readonly kind: "date" }
  | { readonly kind: "json"; readonly inner: Node }
  | UnionNode
  | { readonly kind: "struct"; readonly inner: ObjectNode; readonly make: (fields: Record<string, unknown>) => object }
  | {
      readonly kind: "tagged"
      readonly tag: string
      readonly inner: ObjectNode
      readonly make: (fields: Record<string, unknown>) => object
    }

type UnionNode = {
  readonly kind: "union"
  readonly variants: ReadonlyArray<Node>
  /** A required literal key every object variant declares with distinct values, found when the union is built. */
  readonly key: Discriminator | undefined
}

export type Discriminator = {
  readonly name: string
  readonly literals: ReadonlyArray<Literal>
  readonly variants: ReadonlyMap<Literal, number>
}

export type ObjectNode = {
  readonly kind: "object"
  readonly fields: Readonly<Record<string, FieldNode>>
  readonly unknown: Unknown
  readonly run: Run
}

/** What `object` does with keys it does not declare. */
export type Unknown = "strip" | "reject"

export type FieldNode =
  | { readonly presence: "required"; readonly node: Node }
  | { readonly presence: "optional"; readonly node: Node }
  | { readonly presence: "defaulted"; readonly node: Node; readonly default: () => unknown }

export type CheckNode = {
  readonly [K in keyof Checks]: {
    readonly kind: "check"
    readonly check: K
    readonly params: Checks[K]
    readonly test: (value: never) => boolean
  }
}[keyof Checks]

export type StepNode =
  | CheckNode
  | { readonly kind: "custom"; readonly name: string; readonly test: (value: never) => boolean }
  | {
      readonly kind: "transform"
      readonly decode: (value: never) => unknown
      readonly encode: (value: never) => unknown
    }
  | { readonly kind: "brand"; readonly tag: string }
  | { readonly kind: "meta"; readonly meta: Meta }

/** Annotations `Schema.jsonSchema` copies into its output. */
export type Meta = {
  readonly title?: string
  readonly description?: string
  readonly examples?: ReadonlyArray<unknown>
}

/** `is` validates a value in place: no output is built and transforms do not run. */
export type Mode = "decode" | "encode" | "is"

export type Context = {
  readonly mode: Mode
  readonly issues: Array<Issue>
  /** The path of the value being visited; walkers push and pop around children. */
  readonly path: Array<PropertyKey>
}

export const NodeId: unique symbol = Symbol("Schema.Node")
export const StepId: unique symbol = Symbol("Schema.Step")
export const FieldId: unique symbol = Symbol("Schema.Field")

export const Fail: unique symbol = Symbol("Schema.Fail")
export type Fail = typeof Fail

export const none: ReadonlyArray<never> = []
export const kinds = {
  string: ["string"],
  number: ["number"],
  boolean: ["boolean"],
  null: ["null"],
  undefined: ["undefined"],
  array: ["array"],
  object: ["object"],
  date: ["date"],
} as const satisfies Record<string, ReadonlyArray<Kind>>

export function mismatch(
  context: Context,
  value: unknown,
  expected: ReadonlyArray<Kind>,
  literals: ReadonlyArray<Literal> = none,
): Fail {
  context.issues.push({ _tag: "Mismatch", path: [...context.path], expected, literals, received: kindOf(value) })
  return Fail
}

export const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === "object" && value !== null && !Array.isArray(value)

export function checkIssue(context: Context, check: "isoDateTime" | "json"): Fail {
  context.issues.push({ _tag: "Check", path: [...context.path], check, params: {} })
  return Fail
}
