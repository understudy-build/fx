import type { Result } from "../result/result.types.ts"
import type { Any, Encoded, Schema, Type } from "../schema/schema.types.ts"
import type { BrandError } from "./brand.error.ts"

/**
 * Unique symbol for brand keys to ensure true nominal typing.
 * Using a symbol prevents collision with actual property keys.
 */
declare const BrandSymbol: unique symbol

/**
 * A brand type that adds nominal typing to TypeScript.
 * The brand exists only at the type level - no runtime cost.
 *
 * @template K - The brand key (typically a string literal type)
 */
type Brand<K extends string> = {
  readonly [BrandSymbol]: K
}

/**
 * Create a branded type by intersecting a base type with a brand.
 * The resulting type is structurally compatible with T but nominally unique.
 *
 * This is the low-level representation. Prefer `Brand.nominal` with
 * `Brand.Infer` when defining application domain types.
 *
 * @template T - The base type to brand
 * @template K - The brand key (string literal)
 *
 * @example
 * ```ts
 * type UserId = Branded<string, "UserId">
 * type OrderId = Branded<string, "OrderId">
 *
 * // UserId and OrderId are incompatible even though both are strings
 * declare const userId: UserId
 * declare const orderId: OrderId
 * userId = orderId // Type error!
 * ```
 */
export type Branded<T, K extends string> = T & Brand<K>

/**
 * Extract the base type from a branded type.
 * Useful for working with the underlying value.
 *
 * @template B - A branded type
 */
export type Unbrand<B> = B extends Branded<infer T, string> ? T : B

/**
 * A validation function that checks if a value can be branded.
 * Returns true if the value passes validation, false otherwise.
 *
 * @template T - The base type being validated
 */
export type Validator<T> = (value: T) => boolean

/**
 * Extract the tag literal from a branded type.
 */
export type BrandTag<B> = B extends Branded<unknown, infer Tag> ? Tag : never

/**
 * Named constructor and refinement helper for a nominal brand.
 */
export type NominalBrand<Value, Tag extends string> = {
  readonly tag: Tag
  readonly unsafeMake: (value: Value) => Branded<Value, Tag>
  readonly refine: (
    validator: Validator<Value>,
    errorMessage?: string | ((value: Value) => string),
  ) => (value: Value) => Result<Branded<Value, Tag>, BrandError<Value>>
  readonly is: (validator: Validator<Value>) => (value: Value) => value is Branded<Value, Tag>
}

/** Refined brand helper backed by one canonical schema. */
export type BrandRefinement<S extends Any, Tag extends string> = {
  readonly tag: Tag
  /** The schema with its decoded type branded, for objects and other schema consumers. */
  readonly schema: Schema<Branded<Type<S>, Tag>, Encoded<S>>
  readonly parse: (value: unknown) => Result<Branded<Type<S>, Tag>, BrandError>
  readonly is: (value: unknown) => value is Branded<Type<S>, Tag>
  readonly unsafeMake: (value: Type<S>) => Branded<Type<S>, Tag>
  readonly expect: (value: Encoded<S>) => Branded<Type<S>, Tag>
}

/**
 * Infer the branded value produced by a nominal or refined brand helper.
 * This is the primary way to name a brand created with those helpers.
 *
 * @template B - A helper created by `Brand.nominal` or `Brand.refined`
 *
 * @example
 * ```ts
 * import { Brand } from "@understudy-build/fx"
 *
 * const UserId = Brand.nominal("UserId")<string>()
 * type UserId = Brand.Infer<typeof UserId>
 * ```
 */
export type Infer<B extends { readonly unsafeMake: (value: never) => Branded<unknown, string> }> = ReturnType<
  B["unsafeMake"]
>
