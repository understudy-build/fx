import { err } from "../result/result.constructors.ts"
import type { Result } from "../result/result.types.ts"
import { dual } from "../shared/dual.ts"

type Tagged = { readonly _tag: string }

/**
 * One handler per variant of a discriminated union. Each handler receives its
 * variant and may return its own type.
 *
 * @template T - The discriminated union type (must have readonly _tag)
 */
export type MatchHandlers<T extends Tagged> = {
  readonly [K in T["_tag"]]: (value: Extract<T, { readonly _tag: K }>) => unknown
}

/** Handlers for exactly the variants of `T`: an unknown key is a type error. */
type Exact<H, T extends Tagged> = H & Record<Exclude<keyof H, T["_tag"]>, never>

/** The union of the handlers' return types. */
type Returned<H> = H[keyof H] extends (...args: never) => infer R ? R : never

/**
 * Exhaustive pattern matching for discriminated unions.
 *
 * TypeScript will error if any variant is missing from handlers or a handler
 * names no variant. The result is the union of the handlers' return types.
 * Accepts the value first or, curried, the handlers first for use in `pipe`.
 *
 * @template T - The discriminated union type (must have readonly _tag)
 * @template H - The handlers, one per variant
 * @param value - A discriminated union value with _tag
 * @param handlers - An object with a handler function for each variant
 * @returns The result of calling the matching handler
 */
export const match: {
  <T extends Tagged, const H extends MatchHandlers<T>>(value: T, handlers: Exact<H, T>): Returned<H>
  <T extends Tagged, const H extends MatchHandlers<T>>(handlers: Exact<H, T>): (value: T) => Returned<H>
} = dual(2, (value: Tagged, handlers: Readonly<Record<string, (value: Tagged) => unknown>>): unknown => {
  const handler = handlers[value._tag]
  if (handler === undefined) throw new TypeError(`No handler for variant "${value._tag}"`)
  return handler(value)
})

/**
 * Handlers for some variants of a discriminated union. Each key must name a
 * variant of `T`.
 *
 * @template T - The discriminated union type (must have readonly _tag)
 */
export type PartialMatchHandlers<T extends Tagged> = {
  readonly [K in T["_tag"]]?: (value: Extract<T, { readonly _tag: K }>) => unknown
}

/** The union of the given handlers' return types. */
type HandlerReturn<H> = {
  [K in keyof H]-?: H[K] extends ((value: never) => infer R) | undefined ? R : never
}[keyof H]

/** The variants of `T` that `H` has no handler for. */
type Remainder<T extends Tagged, H> = Exclude<T, { readonly _tag: keyof H & string }>

/**
 * Match some variants of a discriminated union and pass the rest on.
 *
 * A variant with a handler returns the handler's result. Any other variant goes
 * to `onUnhandled`, which defaults to `Result.err`, so recovering from some
 * errors inside `Result.orElse` keeps the others in the error channel. The
 * remainder type drops every handled tag; handler keys must name variants of
 * `T`.
 *
 * Pass `onUnhandled` to keep the rest as is, for unions that are not errors:
 * `Data.matchPartial(state, handlers, (rest) => rest)`.
 *
 * The handlers must be an object literal (or typed with required keys): an
 * object typed with only optional keys counts every key as handled, so the
 * remainder type becomes `never`.
 *
 * @template T - The discriminated union type (must have readonly _tag)
 * @template H - The handlers for some variants
 * @param value - A discriminated union value with _tag
 * @param handlers - Handlers for some variants
 * @param onUnhandled - Receives the variants without a handler; defaults to `Result.err`
 * @returns The handler's result, or what `onUnhandled` returns for the rest
 *
 * @example
 * ```ts
 * const profile = Result.orElse(loadProfile(id), (error) =>
 *   Data.matchPartial(error, { NotFoundError: () => Result.ok(guestProfile) }),
 * )
 * // => Result<Profile, ValidationError | ThrownError>
 *
 * const view = Data.matchPartial(state, { Loading: () => spinner }, (rest) => rest)
 * // => typeof spinner | Loaded | Failed
 * ```
 */
export function matchPartial<T extends Tagged, const H extends PartialMatchHandlers<T>>(
  value: T,
  handlers: Exact<H, T>,
): HandlerReturn<H> | Result<never, Remainder<T, H>>
export function matchPartial<T extends Tagged, const H extends PartialMatchHandlers<T>, R>(
  value: T,
  handlers: Exact<H, T>,
  onUnhandled: (rest: Remainder<T, H>) => R,
): HandlerReturn<H> | R
export function matchPartial(
  value: Tagged,
  handlers: Readonly<Partial<Record<string, (value: Tagged) => unknown>>>,
  onUnhandled: (rest: Tagged) => unknown = err,
): unknown {
  const { _tag: tag } = value
  const handler = Object.hasOwn(handlers, tag) ? handlers[tag] : undefined
  return handler === undefined ? onUnhandled(value) : handler(value)
}
