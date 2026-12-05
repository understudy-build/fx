---
"@understudy-build/fx": minor
---

`Data.TaggedError` keeps the information you give it.

- `message` is the payload's `message` when it is a string, otherwise the tag. A payload `message` that is not a string is a type error.
- A payload `cause` becomes the native `Error` cause (`error.cause`, `new Error(message, { cause })`), and the cause's stack is appended to the error's stack as an indented `Caused by:` block. Tagged causes nest their own blocks.
- `toJSON()` returns a `Data.SerializedTaggedError` with `_tag`, `name`, `message`, `stack`, every payload field and the cause. A cause or payload field that is a tagged error serializes the same way, a native `Error` as `{ name, message, stack, cause }`. Before, `JSON.stringify(error)` dropped the stack, dropped the message unless the payload had one, and turned an `Error` cause into `{}`.
- `MyError.is(value)` narrows to one error class, and `Data.TaggedError.is(value)` narrows to `Data.AnyTaggedError`.
- A payload may not declare `_tag`, `name` or `toJSON`; the constructor call fails to compile.

```ts
class QueryFailed extends Data.TaggedError("QueryFailed")<{
  readonly query: string
  readonly message: string
  readonly cause: unknown
}> {}

const error = new QueryFailed({ query: sql, message: "orders lookup failed", cause: pgError })
error.cause // pgError
error.stack // "QueryFailed: orders lookup failed\n    at …\n  Caused by: Error: connection refused\n      at …"
JSON.stringify(error)
// Before: {"_tag":"QueryFailed","name":"QueryFailed","query":"…","message":"orders lookup failed","cause":{}}
// After:  {"_tag":"QueryFailed","name":"QueryFailed","message":"orders lookup failed","query":"…","stack":"…","cause":{"name":"Error","message":"connection refused","stack":"…"}}
```

`Result.fromTry(fn)` without a `catch` now fails with `Result.ThrownError`, a tagged error whose `cause` is the thrown value as it was thrown and whose `message` is the thrown `Error`'s message (or a description of a thrown non-Error). Before, a thrown `Error` came back as is and anything else became `new Error(String(value))`, losing the original value. The `{ try, catch }` form is unchanged. Match on `"ThrownError"` or check `Result.ThrownError.is(error)`; read the original from `error.cause`.

```ts
// Before
const parsed = Result.fromTry(() => JSON.parse(raw)) // Result<any, Error>
if (Result.isErr(parsed)) parsed.error // the SyntaxError itself

// After
const parsed = Result.fromTry(() => JSON.parse(raw)) // Result<any, Result.ThrownError>
if (Result.isErr(parsed)) parsed.error.cause // the SyntaxError
```

New `Data.matchPartial(value, handlers, onUnhandled?)` matches some variants of a tagged union. Handled tags are removed from the remainder type, and a handler for a tag outside the union is a type error. Unhandled variants go to `onUnhandled`, which defaults to `Result.err`, so it composes with `Result.orElse` to recover from some errors:

```ts
const profile = Result.orElse(loadProfile(id), (error) =>
  Data.matchPartial(error, { NotFoundError: () => Result.ok(guestProfile) }),
)
// Result<Profile, ValidationError | Result.ThrownError>: NotFoundError is gone

const view = Data.matchPartial(state, { Loading: () => spinner }, (rest) => rest)
// typeof spinner | Loaded | Failed
```
