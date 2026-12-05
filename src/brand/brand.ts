/**
 * Nominal branding utilities for lightweight domain types.
 *
 * **Mental model**
 * - Brands let you distinguish semantically different values with the same runtime shape.
 * - Define a named helper with `Brand.nominal`, then derive its type with `Brand.Infer`.
 * - Use `Brand.refined` when the brand owns one canonical validation rule.
 *
 * **Common tasks**
 * - Define a reusable brand with `Brand.nominal` and `Brand.Infer`.
 * - Create trusted branded values with the helper's `unsafeMake` method.
 * - Add boundary validation with the helper's `refine` method.
 * - Define canonical `parse`, `is`, and `expect` operations with `Brand.refined`.
 *
 * **Gotchas**
 * - Branding is a type-level operation and does not change runtime representation.
 * - `unsafeMake` brands without validation. Reserve it for values a trusted boundary already validated.
 *
 * **Quickstart**
 *
 * @example
 * ```ts
 * import { Brand } from "@understudy-build/fx"
 *
 * const UserId = Brand.nominal("UserId")<string>()
 * type UserId = Brand.Infer<typeof UserId>
 *
 * const userId: UserId = UserId.unsafeMake("user_123")
 * // => "user_123" as UserId
 * ```
 *
 * @module
 */
import { deepEquals } from "../equality/equality.ts"
import { Result } from "../result/index.ts"
import type { Result as ResultType } from "../result/result.types.ts"
import { describe } from "../schema/schema.issue.ts"
import { brand, decode, pipe } from "../schema/schema.ts"
import type { Any, Encoded, Type } from "../schema/schema.types.ts"
import { BrandError } from "./brand.error.ts"
import type { BrandRefinement, Branded, NominalBrand } from "./brand.types.ts"

export { BrandError } from "./brand.error.ts"

export type { BrandRefinement, BrandTag, Branded, Infer, NominalBrand, Unbrand, Validator } from "./brand.types.ts"

/* oxlint-disable no-unsafe-type-assertion -- Branding is a deliberate nominal cast at the type level and requires explicit assertions. */

/**
 * Define a reusable value-level namespace for a nominal domain type.
 *
 * A branded type alias is erased at runtime. `nominal` complements it with a
 * stable `tag` and brand-specific helpers, so consumers can construct, refine,
 * and narrow the type without repeating its generic parameters.
 *
 * `nominal` does not define a single invariant. `unsafeMake` brands values without
 * validation; use `refine` or `is` when validation depends on the boundary or
 * use case. Prefer `Brand.refined` when every value of the brand must satisfy
 * one canonical validation rule.
 *
 * Write the tag first, then the runtime representation type.
 *
 * @param tag - The unique string literal that identifies the brand
 * @returns A function that takes the representation type and returns constructors and validation helpers scoped to the brand
 *
 * @example
 * ```ts
 * import { Brand } from "@understudy-build/fx"
 *
 * const UserId = Brand.nominal("UserId")<string>()
 * type UserId = Brand.Infer<typeof UserId>
 *
 * const trustedId: UserId = UserId.unsafeMake("user_123")
 * const parseUserId = UserId.refine((value) => value.startsWith("user_"), "Invalid user id")
 * const parsed = parseUserId("user_123")
 * // => { _tag: "Ok", value: "user_123" }
 * ```
 */
export const nominal =
  <const Tag extends string>(tag: Tag) =>
  <Value>(): NominalBrand<Value, Tag> => {
    type B = Branded<Value, Tag>

    return {
      tag,
      unsafeMake: (value) => value as B,
      refine: (validator, errorMessage) => (value) => {
        if (!validator(value)) {
          const message =
            typeof errorMessage === "function" ? errorMessage(value) : (errorMessage ?? "Brand validation failed")
          return Result.err(new BrandError({ value, message, issues: [{ _tag: "Custom", path: [], name: tag }] }))
        }
        return Result.ok(value as B)
      },
      is:
        (validator) =>
        (value): value is B =>
          validator(value),
    }
  }

/** A brand's schema must decode a value to itself: `is` recognizes values already in canonical form. */
type Representation<S extends Any> = [Encoded<S>] extends [Type<S>]
  ? [Type<S>] extends [Encoded<S>]
    ? unknown
    : { readonly "~representation": "Brand.refined() needs a schema whose decoded type is its encoded type" }
  : { readonly "~representation": "Brand.refined() needs a schema whose decoded type is its encoded type" }

/**
 * Define a named brand backed by one canonical schema.
 *
 * Derive the branded type with `Brand.Infer`, then use `parse` at untrusted
 * boundaries. The helper owns `parse`, `is` and `expect`, and exposes the
 * branded schema at `.schema` for objects and other schema consumers. Use
 * `unsafeMake` only when another trusted boundary has already validated the value.
 *
 * Same-type normalization (such as trimming) is allowed, but `is` only
 * recognizes values the schema already considers canonical.
 *
 * @param tag - The unique string literal that identifies the brand
 * @param schema - The canonical schema; its decoded type must be its encoded type
 * @returns A named helper with safe parsing, guards, and explicit unchecked constructors
 *
 * @example
 * ```ts
 * import { Brand, Schema } from "@understudy-build/fx"
 *
 * const UserId = Brand.refined(
 *   "UserId",
 *   Schema.pipe(Schema.string(), Schema.pattern(/^user_/u)),
 * )
 * type UserId = Brand.Infer<typeof UserId>
 *
 * const parsed = UserId.parse("user_123")
 * // => { _tag: "Ok", value: "user_123" }
 * ```
 */
export const refined = <Tag extends string, S extends Any>(
  tag: Tag,
  schema: S & Representation<S>,
): BrandRefinement<S, Tag> => {
  type B = Branded<Type<S>, Tag>
  const branded = pipe<Type<S>, Encoded<S>, B>(schema, brand(tag))
  const decodeBranded = decode(branded)
  const unsafeMake = (value: Type<S>): B => value as B
  const parse = (value: unknown): ResultType<B, BrandError> => {
    const result = decodeBranded(value)
    if (Result.isOk(result)) return Result.ok(result.value)
    const issues = result.error.issues
    return Result.err(new BrandError({ value, message: describe(issues[0]!), issues }))
  }

  return {
    tag,
    schema: branded,
    unsafeMake,
    parse,
    is: (value: unknown): value is B => {
      const result = decodeBranded(value)
      return Result.isOk(result) && deepEquals(result.value, value)
    },
    expect: (value: Encoded<S>): B => {
      const result = parse(value)
      if (Result.isOk(result)) return result.value
      // Preserve the typed BrandError for callers that opt into expect().
      // oxlint-disable-next-line only-throw-error
      throw result.error
    },
  }
}

/* oxlint-enable no-unsafe-type-assertion */
