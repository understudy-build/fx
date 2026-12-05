import { expectTypeOf, it } from "vitest"

import type { Result as ResultType } from "../../result/result.types.ts"
import { Schema } from "../../schema/index.ts"
import type { Branded } from "../brand.types.ts"
import { Brand } from "../index.ts"

it("exposes construction and validation through named helpers", () => {
  type StandaloneHelpers = Extract<keyof typeof Brand, "make" | "unsafeMake" | "is" | "refine">

  expectTypeOf<StandaloneHelpers>().toEqualTypeOf<never>()
})

it("builds named nominal and refined brand helpers", () => {
  type TeamId = Branded<string, "TeamId">
  type FolderId = Branded<string, "FolderId">

  const TeamId = Brand.nominal("TeamId")<string>()
  const FolderId = Brand.nominal("FolderId")<string>()
  const TeamIdSchema = Schema.pipe(Schema.string(), Schema.pattern(/^team_/u))
  const RefinedTeamId = Brand.refined("TeamId", TeamIdSchema)

  type NominalTeamId = Brand.Infer<typeof TeamId>
  type RefinedTeamId = Brand.Infer<typeof RefinedTeamId>
  type NominalKeys = keyof typeof TeamId
  type RefinedKeys = keyof typeof RefinedTeamId

  expectTypeOf(TeamId.unsafeMake("team_alpha")).toEqualTypeOf<TeamId>()
  expectTypeOf(RefinedTeamId.unsafeMake("team_alpha")).toEqualTypeOf<TeamId>()
  expectTypeOf(RefinedTeamId.parse).toEqualTypeOf<(value: unknown) => ResultType<TeamId, Brand.BrandError>>()
  expectTypeOf(RefinedTeamId.expect("team_alpha")).toEqualTypeOf<TeamId>()
  expectTypeOf<NominalTeamId>().toEqualTypeOf<TeamId>()
  expectTypeOf<RefinedTeamId>().toEqualTypeOf<TeamId>()
  expectTypeOf<NominalKeys>().toEqualTypeOf<"tag" | "unsafeMake" | "refine" | "is">()
  expectTypeOf<RefinedKeys>().toEqualTypeOf<"tag" | "schema" | "parse" | "is" | "unsafeMake" | "expect">()
  expectTypeOf<Schema.Type<typeof RefinedTeamId.schema>>().toEqualTypeOf<TeamId>()
  expectTypeOf<Schema.Encoded<typeof RefinedTeamId.schema>>().toEqualTypeOf<string>()

  const acceptsTeamId = (value: TeamId) => value
  // @ts-expect-error FolderId must not be assignable to TeamId.
  acceptsTeamId(FolderId.unsafeMake("folder_alpha") satisfies FolderId)

  const ParsedNumberSchema = Schema.pipe(Schema.string(), Schema.transform({ decode: Number, encode: String }))
  const typeOnly = () => {
    // @ts-expect-error Brand refinements require a schema whose decoded type is its encoded type.
    Brand.refined("ParsedNumber", ParsedNumberSchema)
  }
  expectTypeOf(typeOnly).toBeFunction()
})
