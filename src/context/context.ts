/**
 * @internal Immutable service contexts behind `Fx`, `Layer`, and `Provide`.
 * Consumers provide services with `Provide.service` or `Provide.layers`.
 */
import { MissingServiceError } from "../service/service.ts"
import type { Key, Tag as ServiceTag, Value } from "../service/service.ts"

/* oxlint-disable no-unsafe-type-assertion -- Context carries a phantom union of service keys. */

const ContextTypeId: unique symbol = Symbol("@understudy-build/fx/Context")

/** An immutable map whose type parameter tracks available service keys. */
export type Context<Services = never> = {
  readonly _tag: "Context"
  readonly [ContextTypeId]: true
  readonly _Services: Services
}

const storage = new WeakMap<Context<unknown>, ReadonlyMap<string, unknown>>()

const fromStorage = <Services>(services: ReadonlyMap<string, unknown>): Context<Services> => {
  const context = Object.freeze({
    _tag: "Context" as const,
    [ContextTypeId]: true as const,
    _Services: undefined as unknown as Services,
  })
  storage.set(context, services)
  return context
}

const servicesOf = (ctx: Context<unknown>): ReadonlyMap<string, unknown> => {
  const services = storage.get(ctx)
  if (services === undefined) throw new TypeError("Invalid Context")
  return services
}

/** Create an empty context. */
export const empty = (): Context => fromStorage(new Map())

/** Create a context containing one service. */
export const make = <Self, K extends string>(service: ServiceTag<Self, K>, impl: Self): Context<K> =>
  fromStorage(new Map([[service.key, impl]]))

/** Merge two contexts. Values from the right context win for repeated keys. */
export const merge = <A, B>(a: Context<A>, b: Context<B>): Context<A | B> =>
  fromStorage(new Map([...servicesOf(a), ...servicesOf(b)]))

/** Return a context without the given service keys. */
export const omit = <Services, Removed extends string>(
  ctx: Context<Services>,
  keys: ReadonlySet<Removed>,
): Context<Exclude<Services, Removed>> =>
  fromStorage(new Map([...servicesOf(ctx)].filter(([key]) => !keys.has(key as Removed))))

/** Resolve a service, throwing `MissingServiceError` when the context lacks its key. */
export const get = <Services, Tag extends ServiceTag<unknown>>(
  ctx: Context<Services>,
  service: Key<Tag> extends Services ? Tag : never,
): Value<Tag> => {
  const services = servicesOf(ctx)
  if (!services.has(service.key)) {
    throw new MissingServiceError({ key: service.key, available: [...services.keys()] })
  }
  return services.get(service.key) as Value<Tag>
}

/* oxlint-enable no-unsafe-type-assertion */
