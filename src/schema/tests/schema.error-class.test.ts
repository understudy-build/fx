import { describe, expect, expectTypeOf, it } from "vitest"

import { Data, Fx, Schema } from "../../index.ts"

const FolderId = Schema.pipe(Schema.string(), Schema.pattern(/^folder_/u), Schema.brand("FolderId"))
class FolderNotFound extends Data.TaggedError("FolderNotFound")<{ readonly folderId: Schema.Type<typeof FolderId> }> {}
const FolderNotFoundSchema = Schema.error(FolderNotFound, { folderId: FolderId })

describe("Schema.error", () => {
  it("decodes the tagged payload into an instance of the error class", () => {
    const decoded = Schema.decode(FolderNotFoundSchema, { _tag: "FolderNotFound", folderId: "folder_1" })

    if (decoded._tag !== "Ok") throw new Error("expected Ok")
    expect(decoded.value).toBeInstanceOf(FolderNotFound)
    expect(decoded.value).toMatchObject({ _tag: "FolderNotFound", folderId: "folder_1" })
    expect(
      Fx.runSync(
        Fx.gen(function* () {
          return yield* decoded.value
        }),
      ),
    ).toMatchObject({ _tag: "Err", error: { folderId: "folder_1" } })
  })

  it("rejects another tag or a payload that misses its schema", () => {
    expect(Schema.decode(FolderNotFoundSchema, { _tag: "NotAMember", folderId: "folder_1" })).toMatchObject({
      _tag: "Err",
      error: { issues: [{ _tag: "Mismatch", path: ["_tag"] }] },
    })
    expect(Schema.decode(FolderNotFoundSchema, { _tag: "FolderNotFound", folderId: "team_1" })).toMatchObject({
      _tag: "Err",
      error: { issues: [{ path: ["folderId"] }] },
    })
  })

  it("encodes an instance to its tagged payload, without message or stack", () => {
    const error = new FolderNotFound({ folderId: "folder_1" as Schema.Type<typeof FolderId> })

    const encoded = Schema.encode(FolderNotFoundSchema, error)

    expect(encoded._tag === "Ok" && encoded.value).toEqual({ _tag: "FolderNotFound", folderId: "folder_1" })
    expect(encoded).toMatchObject({
      _tag: "Ok",
      value: { _tag: "FolderNotFound", folderId: "folder_1" },
    })
  })

  it("describes the wire side as JSON Schema", () => {
    expect(Schema.jsonSchema(FolderNotFoundSchema)).toMatchObject({
      type: "object",
      properties: { _tag: { const: "FolderNotFound" }, folderId: { type: "string" } },
      required: expect.arrayContaining(["_tag", "folderId"]),
    })
  })

  it("types the decoded side as the class and the wire side as the tagged payload", () => {
    expectTypeOf<Schema.Type<typeof FolderNotFoundSchema>>().toEqualTypeOf<FolderNotFound>()
    expectTypeOf<Schema.Encoded<typeof FolderNotFoundSchema>>().toEqualTypeOf<{
      readonly folderId: string
      readonly _tag: "FolderNotFound"
    }>()
    // @ts-expect-error The fields decode to a number; the payload holds a branded string.
    Schema.error(FolderNotFound, { folderId: Schema.number() })
  })
})
