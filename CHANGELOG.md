# @understudy-build/fx

## 0.1.0

### Minor Changes

- [#2](https://github.com/understudy-build/fx/pull/2) [`db945f8`](https://github.com/understudy-build/fx/commit/db945f82fd7e4c60dec73dbf0bdf4996e01f34e6) Thanks [@nicolastoulemont](https://github.com/nicolastoulemont)! - `Data.TaggedError` keeps the information you give it.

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

- [`fc1b521`](https://github.com/understudy-build/fx/commit/fc1b5219625b910341387e42eb46efac66cf73ce) Thanks [@nicolastoulemont](https://github.com/nicolastoulemont)! - First release as `@understudy-build/fx`. The package was published as `@nicolastoulemont/std` up to 0.28.0; change imports from `@nicolastoulemont/std` and `@nicolastoulemont/std/<module>` to `@understudy-build/fx` and `@understudy-build/fx/<module>`. The `@nicolastoulemont/std/fastify` adapter is not part of this package. Changes since `@nicolastoulemont/std` 0.28.0:

  `Schema` now builds its own two-way schemas instead of wrapping zod, valibot or other Standard Schema providers. A `Schema<T, E>` decodes an `E` wire value into a `T` and encodes it back, issues are a closed union you can match on, and the same schema produces JSON Schema 2020-12 for OpenAPI 3.1.

  - Build schemas with `string`, `number`, `boolean`, `literal`, `object`, `array`, `record`, `union`, `optional`, `nullable`, `date` and `json`, then add checks, `transform`, `brand` and `meta` with `Schema.pipe`. `pick`, `omit` and `partial` derive objects.
  - `Schema.decode` replaces `Schema.parse`, and `Schema.encode` validates the typed value before encoding. Both fail with `Schema.Error`, whose `issues` are `Mismatch`, `Missing`, `Unexpected`, `Check`, `Custom` or `Union`, each with a `path`. `Schema.message(issue)` describes one in English.
  - `Schema.jsonSchema(schema)` describes the wire side. `Schema.coerce(schema, raw)` converts query, path and header strings into the numbers and booleans a schema expects.
  - `Schema.union(...variants)` takes any schemas and dispatches on a shared literal key. `Schema.tagged(tag, fields)` and `Schema.struct(fields)` take `Schema` fields; their parse, is and expect members, `Payment.Card`-style accessors and `Schema.Union.VariantNames` are removed.
  - Removed: Standard Schema input everywhere, `Schema.codec` and `Codec.json`/`Codec.discriminated`, `Schema.ProviderError`, `Schema.StructuralValueError`, `ValidationError.withContext`, and `Schema.Input`/`Output`/`SyncSchema`.
  - The package ships one module per file, so bundlers drop the namespace members you do not use: decoding one object now costs about 2.7 KB gzipped instead of 7.7 KB, and importing `Option.isSome` from the root costs 48 bytes.
  - A mismatch on a non-finite number reports `received: "NaN"`, `"Infinity"` or `"-Infinity"` (`Schema.Received`).
  - `Brand.refined(tag, schema)` and `Multithread.fn(..., { error })` take `Schema` values. `Brand.refined` no longer exposes `inputSchema`, and its `BrandError.issues` are `Schema.Issue` values.

  ```ts
  // Before
  import { z } from "zod"
  const User = z.object({ id: z.string().uuid(), age: z.number().int().optional() })
  Schema.parse(User, input)
  const Payment = Schema.union({ Card: z.object({ last4: z.string() }), Transfer: TransferSchema })
  Payment.Card({ last4: "4242" })

  // After
  const User = Schema.object({
    id: Schema.pipe(Schema.string(), Schema.uuid()),
    age: Schema.optional(Schema.pipe(Schema.number(), Schema.integer())),
  })
  Schema.decode(User, input)
  const Card = Schema.tagged("Card", { last4: Schema.string() })
  const Payment = Schema.union(Card, Transfer)
  Card({ last4: "4242" })
  ```

- [#5](https://github.com/understudy-build/fx/pull/5) [`c1ad048`](https://github.com/understudy-build/fx/commit/c1ad048ce0cc00a3f6eadf34be07cf4fe9fcfd93) Thanks [@nicolastoulemont](https://github.com/nicolastoulemont)! - fx now sends and serves HTTP, modeled on Effect v4's http modules. The new `@understudy-build/fx/http` entry imports nothing from `node:`, so it runs on any fetch host.

  - `Client` is a client service over fetch. `Client.layer({ url, headers, retry, fetch })` resolves relative URLs, prepares headers on every attempt, retries transient failures on idempotent methods, and sends `traceparent`. `Client.json(response, schema)` fails with `StatusError` outside 2xx and `DecodeError` on a body that misses its schema; fetch failures are `TransportError`.
  - `Server` serves routes as a fetch handler. The request is a service: handlers yield `Server.params`, `Server.query`, `Server.headers`, `Server.body` and `Server.text`, and return a Web `Response`. `Server.use` applies middleware such as `Provide.layers(...)`, `Server.router` matches routes and opens a server span, `Server.respond` maps every error tag to a response, and `Server.handler(app, runtime)` accepts only an app that cannot fail. `InvalidRequest`, `RouteNotFound`, `MethodNotAllowed`, `PayloadTooLarge` and `UnsupportedMediaType` answer 400, 404, 405, 413 and 415 by default. `Server.cors` answers preflights.
  - `Api` shares endpoint contracts. `Api.implement` serves one, `Api.call` calls it and decodes listed errors back into the same tagged errors, and `Api.openapi` builds an OpenAPI 3.1 document.
  - `@understudy-build/fx/http/node` adds `Node.serve(app, { port, host, drain })`, a layer that listens with `node:http` and drains on `runtime.close()`.

  ```ts
  const ServerLive = pipe(Node.serve(app, { port: 4000, drain: "10 seconds" }), Layer.provide(AppLive))
  const opened = await Runtime.open(ServerLive)
  ```

- [#4](https://github.com/understudy-build/fx/pull/4) [`92fabd3`](https://github.com/understudy-build/fx/commit/92fabd3b223b520f2e6a68f1a21d420db52974fc) Thanks [@nicolastoulemont](https://github.com/nicolastoulemont)! - Add `Layer.provide(layer, dependencies)`. It builds `dependencies` before `layer` and releases them after it, so a server can drain while its database is still open. `layer` sees the dependencies' services, the result provides only `layer`'s outputs, a failed dependency stops `layer` from starting, and a layer value still builds once per graph.

  ```ts
  const ServerLive = pipe(Layer.fx(Server, listen), Layer.provide(AppLive))
  ```

- [#4](https://github.com/understudy-build/fx/pull/4) [`75d3d9f`](https://github.com/understudy-build/fx/commit/75d3d9f6a1cf3e34d95f089f7408db2ac69a32bd) Thanks [@nicolastoulemont](https://github.com/nicolastoulemont)! - Add `Schema.error(ErrorClass, fields)`. It decodes `{ _tag, ...fields }` into a `Data.TaggedError` instance and encodes the instance back to that payload, so a decoded error can be yielded in `Fx.gen`.

  ```ts
  class FolderNotFound extends Data.TaggedError("FolderNotFound")<{ readonly folderId: FolderId }> {}
  const FolderNotFoundSchema = Schema.error(FolderNotFound, { folderId: FolderId })
  ```
