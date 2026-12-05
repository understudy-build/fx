import { describe, expect, it } from "vitest"

import { Exit } from "../../exit/index.ts"
import { Fx } from "../../fx/index.ts"
import { Result } from "../../result/index.ts"
import { Schema } from "../../schema/index.ts"
import type { BrandError } from "../brand.error.ts"
import { Brand } from "../index.ts"

describe("Brand utilities", () => {
  describe("nominal", () => {
    const PositiveNumber = Brand.nominal("PositiveNumber")<number>()
    type PositiveNumber = Brand.Infer<typeof PositiveNumber>

    it("brands trusted values without changing their runtime representation", () => {
      const value: PositiveNumber = PositiveNumber.unsafeMake(42)

      expect(value).toBe(42)
    })

    it("builds contextual Result validators", () => {
      const parsePositive = PositiveNumber.refine(
        (value) => value > 0,
        (value) => `Expected positive, got ${value}`,
      )

      expect(parsePositive(42)).toMatchObject({ _tag: "Ok", value: 42 })
      expect(parsePositive(-5)).toMatchObject({
        _tag: "Err",
        error: { _tag: "BrandError", value: -5, message: "Expected positive, got -5" },
      })
    })

    it("fails with a BrandError tagged error", () => {
      const result = PositiveNumber.refine((value) => value > 0)(-5)

      expect(Result.isErr(result) && result.error).toBeInstanceOf(Brand.BrandError)
      expect(Result.isErr(result) && result.error).toBeInstanceOf(Error)
    })

    it("uses the default refinement error message", () => {
      const parsePositive = PositiveNumber.refine((value) => value > 0)

      expect(parsePositive(-5)).toMatchObject({
        _tag: "Err",
        error: { _tag: "BrandError", value: -5, message: "Brand validation failed" },
      })
    })

    it("builds contextual type guards", () => {
      const isPositive = PositiveNumber.is((value) => value > 0)
      const candidate = 42

      expect(isPositive(candidate)).toBe(true)
      expect(isPositive(-5)).toBe(false)
      if (!isPositive(candidate)) throw new Error("expected PositiveNumber")
      const branded: PositiveNumber = candidate
      expect(branded).toBe(42)
    })

    it("yields refinement failures through Fx", () => {
      const parsePositive = PositiveNumber.refine((value) => value > 0, "Must be positive")
      const computation = Fx.gen(function* () {
        const first = yield* parsePositive(5)
        const second = yield* parsePositive(-10)
        return first + second
      })

      const exit = Fx.runSync(computation)
      expect(Exit.isErr(exit)).toBe(true)
      if (!Exit.isErr(exit)) throw new Error("expected Err")
      const error = exit.error as unknown as BrandError<number>
      expect(error.message).toBe("Must be positive")
    })
  })

  describe("refined", () => {
    const TeamIdSchema = Schema.pipe(
      Schema.string(),
      Schema.check("teamId", (value) => value.startsWith("team_")),
    )
    const TeamId = Brand.refined("TeamId", TeamIdSchema)
    type TeamId = Brand.Infer<typeof TeamId>

    it("parses values with the canonical schema", () => {
      expect(TeamId.parse("team_123")).toMatchObject({ _tag: "Ok", value: "team_123" })
      expect(TeamId.parse("folder_123")).toMatchObject({
        _tag: "Err",
        error: {
          _tag: "BrandError",
          value: "folder_123",
          message: 'Failed check "teamId"',
          issues: [{ _tag: "Custom", path: [], name: "teamId" }],
        },
      })
    })

    it("narrows values with the canonical schema", () => {
      const candidate = "team_123"

      expect(TeamId.is(candidate)).toBe(true)
      expect(TeamId.is("folder_123")).toBe(false)
      if (!TeamId.is(candidate)) throw new Error("expected TeamId")
      const teamId: TeamId = candidate
      expect(teamId).toBe("team_123")
    })

    it("only identifies values that are already in canonical schema form", () => {
      const Trimmed = Brand.refined(
        "Trimmed",
        Schema.pipe(Schema.string(), Schema.transform({ decode: (value) => value.trim(), encode: (value) => value })),
      )

      expect(Trimmed.parse(" value ")).toMatchObject({ _tag: "Ok", value: "value" })
      expect(Trimmed.is(" value ")).toBe(false)
      expect(Trimmed.is("value")).toBe(true)
    })

    it("makes an explicitly trusted value without validation", () => {
      const trusted: TeamId = TeamId.unsafeMake("folder_123")

      expect(trusted).toBe("folder_123")
    })

    it("rethrows a throwing check as a defect", () => {
      const cause = new Error("Validator exploded")
      const Exploding = Brand.refined(
        "Exploding",
        Schema.pipe(
          Schema.string(),
          Schema.check("explodes", () => {
            throw cause
          }),
        ),
      )

      expect(() => Exploding.parse("value")).toThrow(cause)
      expect(() => Exploding.is("value")).toThrow(cause)
    })

    it("expects a valid value or throws its BrandError", () => {
      expect(TeamId.expect("team_123")).toBe("team_123")

      let thrown: unknown
      try {
        TeamId.expect("folder_123")
      } catch (error) {
        thrown = error
      }
      expect(thrown).toMatchObject({ _tag: "BrandError", value: "folder_123" })
    })

    it("composes parsed values with Result utilities", () => {
      expect(Result.unwrapOr(TeamId.unsafeMake("team_fallback"))(TeamId.parse("team_123"))).toBe("team_123")
    })

    it("exposes a branded schema for objects", () => {
      const Team = Schema.object({ id: TeamId.schema })

      expect(Schema.decode(Team, { id: "team_1" })).toMatchObject({ _tag: "Ok", value: { id: "team_1" } })
      expect(TeamId.schema["~standard"].validate("folder_123")).toEqual({
        issues: [{ message: 'Failed check "teamId"', path: [] }],
      })
    })
  })
})
