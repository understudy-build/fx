import { emailRegex, isCalendarDate, isDateTime, uuidRegex } from "./schema.format.ts"
import { phrase } from "./schema.issue.ts"
import type { Checks } from "./schema.issue.ts"
import { StepId } from "./schema.node.ts"
import type { CheckNode } from "./schema.node.ts"
import type { Step } from "./schema.types.ts"

type Sized = { readonly length: number }

function make<K extends keyof Checks, A>(
  check: K,
  params: Checks[K],
  test: (value: A) => boolean,
  describe: (params: Checks[K]) => string,
): Step<A, A> {
  phrase(check, describe)
  // oxlint-disable-next-line no-unsafe-type-assertion -- check and params share K; TypeScript cannot correlate them through the mapped union.
  const node = { kind: "check", check, params, test } as CheckNode
  return { [StepId]: node }
}

/** The string or array has at least `min` items. */
export const minLength = <A extends Sized>(min: number): Step<A, A> =>
  make("minLength", { min }, (value: A) => value.length >= min, minLengthWording)

/** The string or array has at most `max` items. */
export const maxLength = <A extends Sized>(max: number): Step<A, A> =>
  make("maxLength", { max }, (value: A) => value.length <= max, maxLengthWording)

/** The string or array has exactly `length` items. */
export const length = <A extends Sized>(size: number): Step<A, A> =>
  make("length", { length: size }, (value: A) => value.length === size, lengthWording)

/** The string matches `regex`. Global and sticky flags are dropped, so the check keeps no state between calls. */
export const pattern = <A extends string>(regex: RegExp): Step<A, A> => {
  const flags = regex.flags.replaceAll(/[gy]/gu, "")
  const stateless = new RegExp(regex.source, flags)
  return make("pattern", { source: regex.source, flags }, (value: A) => stateless.test(value), patternWording)
}

/** English wording for each check, completing "Expected …". `Schema.message` imports them all. */
export const minLengthWording = (p: Checks["minLength"]): string => `a length of at least ${p.min}`
export const maxLengthWording = (p: Checks["maxLength"]): string => `a length of at most ${p.max}`
export const lengthWording = (p: Checks["length"]): string => `a length of ${p.length}`
export const patternWording = (p: Checks["pattern"]): string => `to match /${p.source}/${p.flags}`
export const emailWording = (): string => "an email address"
export const urlWording = (): string => "a URL"
export const uuidWording = (): string => "a UUID"
export const isoDateWording = (): string => "an ISO date (YYYY-MM-DD)"
export const minWording = (p: Checks["min"]): string => `at least ${p.min}`
export const maxWording = (p: Checks["max"]): string => `at most ${p.max}`
export const integerWording = (): string => "an integer"

export const isoDateTimeWording = (): string => "an ISO date-time"
export const jsonWording = (): string => "valid JSON text"

/** The string is an email address. */
export const email = <A extends string>(): Step<A, A> =>
  make("email", {}, (value: A) => emailRegex.test(value), emailWording)

/** The string is an absolute URL. */
export const url = <A extends string>(): Step<A, A> => make("url", {}, (value: A) => URL.canParse(value), urlWording)

/** The string is a UUID, in any version. */
export const uuid = <A extends string>(): Step<A, A> =>
  make("uuid", {}, (value: A) => uuidRegex.test(value), uuidWording)

/** The string is an ISO calendar date, `YYYY-MM-DD`. */
export const isoDate = <A extends string>(): Step<A, A> =>
  make("isoDate", {}, (value: A) => isCalendarDate(value), isoDateWording)

/** The string is an RFC 3339 date-time with a `Z` or `±hh:mm` offset. */
export const isoDateTime = <A extends string>(): Step<A, A> =>
  make("isoDateTime", {}, (value: A) => isDateTime(value), isoDateTimeWording)

/** The number is at least `min`. */
export const min = <A extends number>(bound: number): Step<A, A> =>
  make("min", { min: bound }, (value: A) => value >= bound, minWording)

/** The number is at most `max`. */
export const max = <A extends number>(bound: number): Step<A, A> =>
  make("max", { max: bound }, (value: A) => value <= bound, maxWording)

/** The number is an integer. */
export const integer = <A extends number>(): Step<A, A> =>
  make("integer", {}, (value: A) => Number.isInteger(value), integerWording)

/**
 * A named predicate. A rejected value reports `Custom { name }`.
 *
 * The predicate must not throw: a throwing check is a defect, and `decode`
 * rethrows it.
 */
export const check = <A>(name: string, test: (value: A) => boolean): Step<A, A> => ({
  [StepId]: { kind: "custom", name, test },
})
