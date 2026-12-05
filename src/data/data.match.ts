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
