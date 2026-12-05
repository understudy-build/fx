---
"@understudy-build/fx": minor
---

Add `Schema.error(ErrorClass, fields)`. It decodes `{ _tag, ...fields }` into a `Data.TaggedError` instance and encodes the instance back to that payload, so a decoded error can be yielded in `Fx.gen`.

```ts
class FolderNotFound extends Data.TaggedError("FolderNotFound")<{ readonly folderId: FolderId }> {}
const FolderNotFoundSchema = Schema.error(FolderNotFound, { folderId: FolderId })
```
