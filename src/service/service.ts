/**
 * Service tags for `Fx` dependency injection.
 *
 * A tag's key is the service identity, in the type system and at runtime:
 * two tags with the same key are the same service.
 *
 * @module
 */
import { FxTypeId } from "../fx/fx.types.ts"
import type { Fx } from "../fx/fx.types.ts"

/* oxlint-disable no-unsafe-type-assertion -- Service tags carry phantom generic metadata. */

/** A service tag created by {@link tag}. Yielding it requires the service `K`. */
export type Tag<Self, K extends string = string> = Fx<Self, never, K> & {
  readonly _tag: "Service"
  readonly key: K
  readonly _Self: Self
  [Symbol.iterator](): Generator<Tag<Self, K>, Self, unknown>
}

/** The requirement a tag adds: its key. */
export type Key<T> = T extends Tag<unknown, infer K> ? K : never

/** The implementation a tag accepts. */
export type Value<T> = T extends Tag<infer Self> ? Self : never

type IsUnion<T, U = T> = T extends unknown ? ([U] extends [T] ? false : true) : never

/**
 * One string literal. `string`, template patterns, and unions would let one
 * tag satisfy requirements it does not provide.
 */
type Literal<K extends string> = Record<never, never> extends Record<K, 1> ? never : true extends IsUnion<K> ? never : K

/**
 * Structured invariant defect for an absent service.
 *
 * @example
 * ```ts
 * const error = new Service.MissingServiceError({ key: "Clock", available: [] })
 * // => error.message === 'Service "Clock" not found. Available services: [].'
 * ```
 */
export class MissingServiceError extends Error {
  readonly _tag = "MissingServiceError"
  readonly key: string
  readonly available: ReadonlyArray<string>

  constructor(options: { readonly key: string; readonly available: ReadonlyArray<string> }) {
    super(`Service "${options.key}" not found. Available services: [${options.available.join(", ")}].`)
    this.name = "MissingServiceError"
    this.key = options.key
    this.available = options.available
  }
}

/**
 * Create a service tag. The key is the service identity; libraries should
 * namespace theirs, e.g. `"@acme/db/Pool"`.
 *
 * @example
 * ```ts
 * const Clock = Service.tag<{ readonly now: () => number }>()("Clock")
 * // => Clock.key === "Clock"
 * ```
 */
export function tag<Self>(): <const K extends string>(key: Literal<K>) => Tag<Self, K> {
  return <const K extends string>(key: Literal<K>): Tag<Self, K> => {
    const service: Tag<Self, K> = Object.freeze({
      _tag: "Service" as const,
      key,
      _Self: undefined as unknown as Self,
      [FxTypeId]: {},
      *[Symbol.iterator](): Generator<Tag<Self, K>, Self, unknown> {
        return (yield service) as Self
      },
    })
    return service
  }
}

/* oxlint-enable no-unsafe-type-assertion */
