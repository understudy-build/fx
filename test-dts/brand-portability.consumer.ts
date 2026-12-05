import { Brand, Schema } from "@understudy-build/fx"
import type { Branded as RootBranded } from "@understudy-build/fx"
import type { Branded as BrandEntryBranded } from "@understudy-build/fx/brand"

const TeamIdBrand = Brand.refined("TeamId", Schema.pipe(Schema.string(), Schema.pattern(/^team/u)))
declare const unknownTeamId: unknown

const parsedTeamId = TeamIdBrand.parse(unknownTeamId)
void parsedTeamId

export type TeamId = Brand.Infer<typeof TeamIdBrand>

const rootBranded: RootBranded<string, "TeamId"> = TeamIdBrand.unsafeMake("team_test")
const brandEntryBranded: BrandEntryBranded<string, "TeamId"> = rootBranded
void brandEntryBranded

export const TeamIdSchema = TeamIdBrand.schema

export const TeamSchema = Schema.object({
  id: TeamIdSchema,
})
