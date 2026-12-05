/** Where an issue sits inside the decoded value: object keys and array indexes. */
export type Path = ReadonlyArray<PropertyKey>

/** The runtime kind of a value, as an issue reports it. */
export type Kind =
  | "string"
  | "number"
  | "bigint"
  | "boolean"
  | "symbol"
  | "undefined"
  | "null"
  | "function"
  | "array"
  | "date"
  | "object"

/** What an issue reports it received: a kind, or a number `number()` rejects for being non-finite. */
export type Received = Kind | "NaN" | "Infinity" | "-Infinity"

/** A value a `Schema.literal()` accepts. */
export type Literal = string | number | boolean

/** Parameters each built-in check reports when it rejects a value. */
export type Checks = {
  readonly minLength: { readonly min: number }
  readonly maxLength: { readonly max: number }
  readonly length: { readonly length: number }
  readonly pattern: { readonly source: string; readonly flags: string }
  readonly email: Readonly<Record<never, never>>
  readonly url: Readonly<Record<never, never>>
  readonly uuid: Readonly<Record<never, never>>
  readonly isoDate: Readonly<Record<never, never>>
  readonly isoDateTime: Readonly<Record<never, never>>
  readonly min: { readonly min: number }
  readonly max: { readonly max: number }
  readonly integer: Readonly<Record<never, never>>
  readonly json: Readonly<Record<never, never>>
}

/** The value has the wrong kind, or is not one of the accepted literals. */
export type Mismatch = {
  readonly _tag: "Mismatch"
  readonly path: Path
  /** Kinds accepted at this position. */
  readonly expected: ReadonlyArray<Kind>
  /** Literal values accepted at this position. */
  readonly literals: ReadonlyArray<Literal>
  readonly received: Received
}

/** A required key is absent. */
export type Missing = { readonly _tag: "Missing"; readonly path: Path }

/** A key the object does not declare, under `{ unknown: "reject" }`. The last path segment is the key. */
export type Unexpected = { readonly _tag: "Unexpected"; readonly path: Path }

/** A built-in check rejected the value. */
export type Check = {
  readonly [K in keyof Checks]: {
    readonly _tag: "Check"
    readonly path: Path
    readonly check: K
    readonly params: Checks[K]
  }
}[keyof Checks]

/** A `Schema.check()` predicate rejected the value. */
export type Custom = { readonly _tag: "Custom"; readonly path: Path; readonly name: string }

/** No union variant accepted the value. Each entry lists one variant's issues. */
export type Union = {
  readonly _tag: "Union"
  readonly path: Path
  readonly variants: ReadonlyArray<ReadonlyArray<Issue>>
}

/** Why a schema rejected a value. Issues never hold the rejected value itself. */
export type Issue = Mismatch | Missing | Unexpected | Check | Custom | Union

export function kindOf(value: unknown): Received {
  if (typeof value === "number" && !Number.isFinite(value)) {
    if (Number.isNaN(value)) return "NaN"
    return value > 0 ? "Infinity" : "-Infinity"
  }
  if (value === null) return "null"
  if (Array.isArray(value)) return "array"
  if (value instanceof Date) return "date"
  return typeof value
}

const quote = (value: Literal): string => (typeof value === "string" ? JSON.stringify(value) : String(value))

type Phrase<K extends keyof Checks> = (params: Checks[K]) => string

/**
 * The English wording of each built-in check, registered by its builder when
 * it is called. A check that was never built cannot report an issue, so a
 * bundle carries only the wording of the checks it uses.
 */
const phrases = new Map<keyof Checks, Phrase<never>>()

export function phrase<K extends keyof Checks>(check: K, describe: Phrase<K>): void {
  phrases.set(check, describe)
}

const registered = (issue: Check): string => {
  const describe = phrases.get(issue.check) as Phrase<typeof issue.check> | undefined
  return describe === undefined ? `Failed check "${issue.check}"` : `Expected ${describe(issue.params as never)}`
}

/**
 * Describe an issue in English, wording checks through `checks`. Fx schemas'
 * Standard Schema output uses the wording their own checks registered.
 */
export function describe(issue: Issue, checks: (issue: Check) => string = registered): string {
  switch (issue._tag) {
    case "Mismatch": {
      const expected = [...issue.literals.map(quote), ...issue.expected]
      return `Expected ${expected.join(" | ")}, received ${issue.received}`
    }
    case "Missing":
      return "Missing required key"
    case "Unexpected":
      return "Unexpected key"
    case "Check":
      return checks(issue)
    case "Custom":
      return `Failed check "${issue.name}"`
    case "Union":
      return "Expected one of the union variants"
  }
}
