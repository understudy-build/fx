import { expectTypeOf, it } from "vitest"

import { Result } from "../../result/index.ts"
import { Data } from "../index.ts"

class NotFoundError extends Data.TaggedError("NotFoundError")<{ readonly id: string }> {}
class ValidationError extends Data.TaggedError("ValidationError")<{ readonly field: string }> {}
type Profile = { readonly name: string }
type ProfileError = NotFoundError | ValidationError | Result.ThrownError

type Loading = { readonly _tag: "Loading" }
type Loaded = { readonly _tag: "Loaded"; readonly profile: Profile }
type Failed = { readonly _tag: "Failed"; readonly reason: string }
type State = Loading | Loaded | Failed

const profile = Result.err(new NotFoundError({ id: "u1" })) as Result.Result<Profile, ProfileError>
const state = { _tag: "Loading" } as State

it("removes handled tags from the error channel inside Result.orElse", () => {
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- tagged errors are Error instances, which are never readonly
  const recovered = Result.orElse(profile, (error) =>
    Data.matchPartial(error, { NotFoundError: () => Result.ok<Profile>({ name: "guest" }) }),
  )

  expectTypeOf(recovered).toEqualTypeOf<Result.Result<Profile, ValidationError | Result.ThrownError>>()
})

it("types the handlers' variants and the default remainder", () => {
  const matched = Data.matchPartial(state, {
    Loading: (loading) => {
      expectTypeOf(loading).toEqualTypeOf<Loading>()
      return "spinner" as const
    },
    Failed: ({ reason }) => reason.length,
  })

  expectTypeOf(matched).toEqualTypeOf<"spinner" | number | Result.Result<never, Loaded>>()
})

it("returns the onUnhandled result for the remainder", () => {
  const view = Data.matchPartial(state, { Loading: () => "spinner" as const }, (rest) => rest)
  const counted = Data.matchPartial(state, { Loading: () => 0 }, ({ _tag: tag }) => tag.length)

  expectTypeOf(view).toEqualTypeOf<"spinner" | Loaded | Failed>()
  expectTypeOf(counted).toEqualTypeOf<number>()
})

it("rejects handlers for tags outside the union", () => {
  // @ts-expect-error Idle is not a variant of State.
  Data.matchPartial(state, { Loading: () => 1, Idle: () => 2 })

  expectTypeOf<{ Idle: () => number }>().not.toExtend<Data.PartialMatchHandlers<State>>()
})
