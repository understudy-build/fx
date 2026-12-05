import { Schema } from "@understudy-build/fx"

type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false
type Expect<T extends true> = T

const FolderId = Schema.pipe(Schema.string(), Schema.minLength(1), Schema.brand("FolderId"))

export const FolderCreated = Schema.tagged("FolderCreated", { folderId: FolderId })
export const FolderDeleted = Schema.tagged("FolderDeleted", { folderId: FolderId })
export const FolderEvent = Schema.union(FolderCreated, FolderDeleted)

export const User = Schema.object({
  id: Schema.pipe(Schema.string(), Schema.uuid()),
  role: Schema.optional(Schema.literal("admin", "member"), { default: () => "member" as const }),
  nickname: Schema.optional(Schema.string()),
  createdAt: Schema.date(),
})
export const UserUpdate = Schema.partial(Schema.omit(User, ["id"]))
export const Filters = Schema.struct({ query: Schema.string(), page: Schema.number() })

// Result-returning values stay local: Result's own declaration naming is outside this check.
const decodeEvent = Schema.decode(FolderEvent)
const encodeUser = Schema.encode(User)
void [decodeEvent, encodeUser]
export const userDocument = Schema.jsonSchema(User)

type _Created = Expect<Equal<Schema.Type<typeof FolderCreated>["_tag"], "FolderCreated">>
type _Wire = Expect<Equal<Schema.Encoded<typeof User>["createdAt"], string>>

declare const query: unknown
const decoded = Schema.decode(User, Schema.coerce(User, query))
if (decoded._tag === "Ok") {
  const role: "admin" | "member" = decoded.value.role
  void role
}
