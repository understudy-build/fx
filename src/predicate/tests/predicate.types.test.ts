import { describe, expectTypeOf, it } from "vitest"

import { Predicate } from "../index.ts"
import type { Predicate as PredicateType, Refinement } from "../predicate.types.ts"

type TeamRole = "Admin" | "Member"

type TeamRoleSubject = {
  teamRole: TeamRole | null
}

type TeamNameSubject = {
  name: string
}

type UserTeam = TeamRoleSubject &
  TeamNameSubject & {
    userId: string
  }

const isTeamAdmin = (team: TeamRoleSubject) => team.teamRole === "Admin"

const isNotPersonalTeam = (team: TeamNameSubject) => team.name !== "Personal"

const isNotUser = (userId: string) => (team: Pick<UserTeam, "userId">) => team.userId !== userId

describe("Predicate type inference", () => {
  describe("and", () => {
    it("infers an intersection input from mixed predicate subjects", () => {
      const canManageTeam = Predicate.and(isTeamAdmin, isNotPersonalTeam)

      expectTypeOf<Parameters<typeof canManageTeam>[0]>().toEqualTypeOf<{
        teamRole: TeamRole | null
        name: string
      }>()

      canManageTeam({ teamRole: "Admin", name: "Core" })

      // @ts-expect-error composed predicate requires the name slice
      canManageTeam({ teamRole: "Admin" })

      // @ts-expect-error composed predicate requires the teamRole slice
      canManageTeam({ name: "Core" })
    })

    it("preserves homogeneous predicate inference", () => {
      const isPositive = (n: number) => n > 0
      const isEven = (n: number) => n % 2 === 0

      const isPositiveEven = Predicate.and(isPositive, isEven)

      expectTypeOf(isPositiveEven).toEqualTypeOf<PredicateType<number>>()
    })

    it("preserves explicit generic composition", () => {
      const canManageOtherTeam = Predicate.and<UserTeam>(isTeamAdmin, isNotUser("user-1"))

      expectTypeOf(canManageOtherTeam).toEqualTypeOf<PredicateType<UserTeam>>()

      canManageOtherTeam({ teamRole: "Admin", name: "Core", userId: "user-2" })
    })
  })

  describe("or", () => {
    it("infers an intersection input from mixed predicate subjects", () => {
      const isManageableTeam = Predicate.or(isTeamAdmin, isNotPersonalTeam)

      expectTypeOf<Parameters<typeof isManageableTeam>[0]>().toEqualTypeOf<{
        teamRole: TeamRole | null
        name: string
      }>()

      isManageableTeam({ teamRole: "Admin", name: "Core" })

      // @ts-expect-error composed predicate requires the name slice
      isManageableTeam({ teamRole: "Admin" })

      // @ts-expect-error composed predicate requires the teamRole slice
      isManageableTeam({ name: "Core" })
    })

    it("preserves homogeneous predicate inference", () => {
      const isZero = (n: number) => n === 0
      const isNegative = (n: number) => n < 0

      const isNotPositive = Predicate.or(isZero, isNegative)

      expectTypeOf(isNotPositive).toEqualTypeOf<PredicateType<number>>()
    })

    it("preserves explicit generic composition", () => {
      const canViewTeam = Predicate.or<UserTeam>(isTeamAdmin, isNotUser("user-1"))

      expectTypeOf(canViewTeam).toEqualTypeOf<PredicateType<UserTeam>>()

      canViewTeam({ teamRole: "Admin", name: "Core", userId: "user-2" })
    })
  })

  describe("refinements", () => {
    const isString = (value: unknown): value is string => typeof value === "string"
    const isNumber = (value: unknown): value is number => typeof value === "number"
    const isUserId = (value: string): value is `user_${string}` => value.startsWith("user_")

    it("narrows to the union of guarded types with or", () => {
      const isStringOrNumber = Predicate.or(isString, isNumber)

      expectTypeOf(isStringOrNumber).toEqualTypeOf<Refinement<unknown, string | number>>()

      const value: unknown = "a"
      if (isStringOrNumber(value)) expectTypeOf(value).toEqualTypeOf<string | number>()
    })

    it("narrows to the intersection of guarded types with and", () => {
      const isStringUserId = Predicate.and(isString, isUserId)
      const value = "user_1" as string

      expectTypeOf(isStringUserId(value) ? value : undefined).toEqualTypeOf<`user_${string}` | undefined>()
    })

    it("falls back to a boolean predicate when an argument is not a refinement", () => {
      const isLong = (value: string) => value.length > 3
      const isLongUserId = Predicate.and(isUserId, isLong)

      expectTypeOf(isLongUserId).toEqualTypeOf<PredicateType<string>>()
    })

    it("narrows to the excluded type with not", () => {
      const isNotString = Predicate.not((value: string | number): value is string => typeof value === "string")

      expectTypeOf(isNotString).toEqualTypeOf<Refinement<string | number, number>>()
    })

    it("keeps boolean predicates boolean with not", () => {
      const isOdd = Predicate.not((n: number) => n % 2 === 0)

      expectTypeOf(isOdd).toEqualTypeOf<PredicateType<number>>()
    })
  })

  describe("contains", () => {
    it("returns a string predicate", () => {
      const containsConnection = Predicate.contains("connection", { case: "insensitive" })

      expectTypeOf(containsConnection).toEqualTypeOf<PredicateType<string>>()

      containsConnection("Database connection refused")
    })

    it("requires a valid case policy when options are provided", () => {
      expectTypeOf(Predicate.contains("connection")).toEqualTypeOf<PredicateType<string>>()
      expectTypeOf(Predicate.contains("connection", { case: "sensitive" })).toEqualTypeOf<PredicateType<string>>()
      expectTypeOf(Predicate.contains("connection", { case: "insensitive" })).toEqualTypeOf<PredicateType<string>>()

      // @ts-expect-error options must state the case policy
      Predicate.contains("connection", {})

      // @ts-expect-error unsupported case policy
      Predicate.contains("connection", { case: "folded" })
    })
  })
})
