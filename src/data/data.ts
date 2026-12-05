/**
 * Structural data constructors for tagged objects, structs, tuples, and arrays.
 *
 * **Mental model**
 * - `Data` helpers create immutable-friendly values with structural equality semantics.
 * - `Data.struct` creates immutable-friendly object values with structural equality semantics.
 * - Use `tagged` and `TaggedError` to model domain objects and errors.
 *
 * **Common tasks**
 * - Build tagged records via `Data.tagged`.
 * - Build struct values via `Data.struct`.
 * - Define typed tagged errors with `Data.TaggedError`.
 * - Create structural containers with `Data.struct`, `Data.tuple`, and `Data.array`.
 *
 * **Gotchas**
 * - `Data` helpers are value-level utilities, not validation schemas.
 * - Prefer explicit tagged names for debugging and pattern matching.
 *
 * **Quickstart**
 *
 * @example
 * ```ts
 * import { Data } from "@understudy-build/fx"
 *
 * const User = Data.tagged("User")<{ id: string }>()
 * const user = User({ id: "u1" })
 * // => { _tag: "User", id: "u1" }
 * ```
 *
 * @module
 */
import { array as arrayImpl } from "./data.array.ts"
import { DataContractError } from "./data.contract-error.ts"
import { match as matchImpl, matchPartial as matchPartialImpl } from "./data.match.ts"
export type { MatchHandlers, PartialMatchHandlers } from "./data.match.ts"
import { struct as structImpl } from "./data.struct.ts"
import { TaggedError as TaggedErrorImpl } from "./data.tagged-error.ts"
import { tagged as taggedImpl } from "./data.tagged.ts"
export type {
  AnyTaggedError,
  SerializedTaggedError,
  TaggedErrorClass,
  TaggedErrorCore,
  TaggedErrorFactory,
  TaggedErrorInstance,
  PayloadOf,
  TagOf,
} from "./data.tagged-error.types.ts"
export type { DataContractErrorReason as ContractErrorReason } from "./data.contract-error.ts"
export type {
  ArrayValue,
  StructuralPrimitive,
  StructuralRecord,
  StructuralValue,
  StructValue,
  TaggedConstructor,
  TaggedPayload,
  TaggedValue,
  TupleValue,
} from "./data.types.ts"
import { tuple as tupleImpl } from "./data.tuple.ts"

/**
 * Construct tagged data objects.
 *
 * @example
 * ```ts
 * import { Data } from "@understudy-build/fx"
 *
 * const User = Data.tagged("User")<{ id: string }>()
 * const user = User({ id: "u1" })
 * // => { _tag: "User", id: "u1" }
 * ```
 */
export const tagged = taggedImpl

/**
 * Programmer error raised when a value falls outside the supported structural domain.
 * Its `_tag` is `"DataContractError"`.
 *
 * @example
 * ```ts
 * const error = new Data.ContractError({
 *   reason: "UnsupportedType",
 *   path: ["handler"],
 *   description: "Functions are not supported.",
 * })
 * error.reason
 * // => "UnsupportedType"
 * ```
 */
export const ContractError = DataContractError

/**
 * Instance type of {@link ContractError}.
 */
export type ContractError = DataContractError

/**
 * Construct tagged error classes. `message` comes from the payload or defaults
 * to the tag, a payload `cause` joins the native cause chain and the stack, and
 * `JSON.stringify` keeps the tag, payload, stack and cause. `MyError.is(value)`
 * guards one class; `Data.TaggedError.is(value)` guards any tagged error.
 *
 * @example
 * ```ts
 * import { Data } from "@understudy-build/fx"
 *
 * class NotFoundError extends Data.TaggedError("NotFoundError")<{ id: string }> {}
 * const error = new NotFoundError({ id: "u1" })
 * // => { _tag: "NotFoundError", id: "u1" }
 * NotFoundError.is(error)
 * // => true
 * ```
 */
export const TaggedError = TaggedErrorImpl

/**
 * Construct immutable-like structs with stable structural behavior.
 *
 * @example
 * ```ts
 * const point = Data.struct({ x: 1, y: 2 })
 * const same = point.equals({ x: 1, y: 2 })
 * // => true
 * ```
 */
export const struct = structImpl

/**
 * Match over tagged data by discriminator tag.
 *
 * @example
 * ```ts
 * import { Data } from "@understudy-build/fx"
 *
 * const label = Data.match({ _tag: "Circle", radius: 2 } as const, {
 *   Circle: (circle) => `r=${circle.radius}` ,
 * })
 * // => "r=2"
 * ```
 */
export const match = matchImpl

/**
 * Match some variants of a tagged union. Handled tags leave the remainder
 * type; unhandled variants go to `onUnhandled`, which defaults to `Result.err`.
 *
 * @example
 * ```ts
 * import { Data, Result } from "@understudy-build/fx"
 *
 * const profile = Result.orElse(loadProfile(id), (error) =>
 *   Data.matchPartial(error, { NotFoundError: () => Result.ok(guestProfile) }),
 * )
 * // => Result<Profile, ValidationError>
 *
 * const view = Data.matchPartial(state, { Loading: () => "spinner" }, (rest) => rest)
 * // => "spinner" | Loaded | Failed
 * ```
 */
export const matchPartial = matchPartialImpl

/**
 * Construct immutable-like tuples with stable structural behavior.
 *
 * @example
 * ```ts
 * import { Data } from "@understudy-build/fx"
 *
 * const pair = Data.tuple("left", 1)
 * const first = pair[0]
 * // => "left"
 * ```
 */
export const tuple = tupleImpl

/**
 * Construct immutable-like arrays with stable structural behavior.
 *
 * @example
 * ```ts
 * import { Data } from "@understudy-build/fx"
 *
 * const ids = Data.array(["a", "b"])
 * const upper = ids.map((id) => id.toUpperCase())
 * // => ["A", "B"]
 * ```
 */
export const array = arrayImpl
