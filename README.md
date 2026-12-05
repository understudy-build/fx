# @understudy-build/fx

`@understudy-build/fx` is a small functional toolkit for TypeScript applications. Its core is a single-color typed effect system, two-way schemas for runtime boundaries, and immutable domain values with explicit failure states.

```bash
pnpm add @understudy-build/fx
```

Import namespaces from the package root, or use subpath imports such as `@understudy-build/fx/fx` when you want a narrower module boundary.

## Effect system

`Fx<A, E, R>` describes a computation that:

- succeeds with `A`
- fails with a typed domain error `E`
- requires services identified by `R`

Building an `Fx` does not run it. Every workflow has the same `Fx` type and composes through ordinary generators, whether it later suspends on a promise or stays synchronous. Provide every requirement, then choose an explicit terminal: `Fx.runSync` returns an `Exit` immediately and defects if the workflow reaches asynchronous work; `Fx.runPromise` can execute any `Fx` and returns `Promise<Exit>`.

```text
Fx.gen builds Fx<A, E, R>
            |
            v
Layer / Provide resolve R
            |
            v
runSync or runPromise starts a root fiber
            |
            +-- Ok<A>
            +-- Err<E>
            +-- Defect
            `-- Interrupted
```

The next sections build one feature, reading a folder that belongs to a team, from database calls to an HTTP response. Each block continues the previous one.

### Turn I/O into typed effects

Workflows receive domain values, not raw input. Route parameters and bodies are decoded before a workflow runs; see [Schema](#schema). Each ID schema owns its validation rule once, and its brand prevents a `UserId` from being passed where a `FolderId` is expected.

`Fx.tryPromise` lifts a promise and maps its rejection to a domain error. Yielding a tagged error stops the workflow and adds that error to its type.

```ts
import { Data, Fx, Schema } from "@understudy-build/fx"

const UserId = Schema.pipe(Schema.string(), Schema.pattern(/^user_/u), Schema.brand("UserId"))
type UserId = Schema.Type<typeof UserId>
const TeamId = Schema.pipe(Schema.string(), Schema.pattern(/^team_/u), Schema.brand("TeamId"))
type TeamId = Schema.Type<typeof TeamId>
const FolderId = Schema.pipe(Schema.string(), Schema.pattern(/^folder_/u), Schema.brand("FolderId"))
type FolderId = Schema.Type<typeof FolderId>

type Folder = { readonly id: FolderId; readonly teamId: TeamId; readonly name: string }

class DatabaseFailed extends Data.TaggedError("DatabaseFailed")<{
  readonly operation: string
  readonly cause: unknown
}> {}
class FolderNotFound extends Data.TaggedError("FolderNotFound")<{ readonly folderId: FolderId }> {}
class NotAMember extends Data.TaggedError("NotAMember")<{ readonly userId: UserId; readonly teamId: TeamId }> {}

// db is the application's database client; queries resolve to a row or undefined.
const getFolderById = Fx.gen(function* (folderId: FolderId) {
  const folder = yield* Fx.tryPromise({
    try: () => db.folders.findFirst({ where: { id: folderId } }),
    catch: (cause) => new DatabaseFailed({ operation: "folders.getById", cause }),
  })
  if (!folder) return yield* new FolderNotFound({ folderId })
  return folder
})

const isMember = Fx.gen(function* (userId: UserId, teamId: TeamId) {
  const membership = yield* Fx.tryPromise({
    try: () => db.memberships.findFirst({ where: { userId, teamId } }),
    catch: (cause) => new DatabaseFailed({ operation: "teams.isMember", cause }),
  })
  if (!membership) return yield* new NotAMember({ userId, teamId })
  return membership
})
```

`getFolderById` has type `(folderId: FolderId) => Fx<Folder, DatabaseFailed | FolderNotFound>`. A generator with parameters becomes a reusable factory. `Data.TaggedError` creates native `Error` instances with a stable `_tag`, payload, and stack; the tag is what callers match on later. The error's `message` is the payload's `message`, or the tag when the payload has none. A payload `cause`, like the one `DatabaseFailed` carries, becomes the native `Error` cause and its stack is appended under an indented `Caused by:` line, so a logged `DatabaseFailed` shows the driver error behind it. `JSON.stringify(error)` keeps the tag, name, message, stack, payload and the whole cause chain. `FolderNotFound.is(value)` checks for one error class and `Data.TaggedError.is(value)` for any tagged error. A payload may not declare `_tag`, `name` or `toJSON`. Use `Fx.promise` when rejection is a bug rather than an expected failure: it becomes a defect instead of a typed error. Both promise adapters receive an `AbortSignal`; pass it to APIs that support cancellation.

### Compose services into a workflow

Group the effects of one domain behind a service tag. The tag's key is the service identity: two tags with the same key are the same service, so libraries should namespace theirs (`"@acme/db/Pool"`). Service methods return `Fx`, so callers keep their error channels.

```ts
import { Layer, Service } from "@understudy-build/fx"

const Folders = Service.tag<{ readonly getById: typeof getFolderById }>()("Folders")
const FoldersLive = Layer.ok(Folders, { getById: getFolderById })

const Teams = Service.tag<{ readonly isMember: typeof isMember }>()("Teams")
const TeamsLive = Layer.ok(Teams, { isMember })

const CurrentActor = Service.tag<{ readonly userId: UserId }>()("CurrentActor")
const CurrentActorLive = (userId: UserId) => Layer.ok(CurrentActor, { userId })

const readFolder = Fx.gen(function* (folderId: FolderId) {
  const { userId } = yield* CurrentActor
  const folders = yield* Folders
  const teams = yield* Teams

  const folder = yield* folders.getById(folderId)
  yield* teams.isMember(userId, folder.teamId)
  return folder
})
```

Yielding a tag returns its implementation and adds its key to the requirements. `readFolder` has type `Fx<Folder, DatabaseFailed | FolderNotFound | NotAMember, "CurrentActor" | "Folders" | "Teams">`: the compiler collects every failure and every service from the generator body. To name a requirement in a signature, write `type Folders = Service.Key<typeof Folders>`. Nothing here knows about the database, HTTP, or the authenticated user; `CurrentActor` is a request-scoped service that the edge provides per call.

Use `Layer.ok` for a fixed service and `Layer.fx` when construction is itself an effect that may need other services. When construction opens a resource, build it with `Fx.acquireRelease`. `Layer.fx` hands the builder the scope of the graph run, so the release runs once the program that used the service finishes, whether it succeeded, failed, or was interrupted:

```ts
const DbLive = Layer.fx(
  Db,
  Fx.acquireRelease(connect, (db) => Fx.promise(() => db.end())),
)
```

Acquisition and registration of the release are uninterruptible, so an opened connection is always closed.

`Layer.merge` builds its members in argument order. When one layer must build after a whole graph and release before it, such as a server that must drain while its database is still open, give it that graph with `Layer.provide`. The result provides only the outer layer's outputs:

```ts
const ServerLive = pipe(Node.serve(app, { port: 4000 }), Layer.provide(AppLive))
```

### Run at the application edge

Provide the layers, run, and translate every outcome. `Provide.layers` resolves the graph by service key, regardless of layer order, and the terminal only accepts an effect whose requirements have all been provided.

A named operation creates a trace span, timing, and shared log fields. Nested operations inherit their parent span and fields. Install loggers at the edge with the other layers. `Log.json()` and `Log.text()` write `info` and above; pass `{ level: "debug" }` to include `fx.operation.started` and other debug events.

```ts
import { Exit, Log, Provide, pipe } from "@understudy-build/fx"

const AppLive = Layer.merge(FoldersLive, TeamsLive, Log.layer(Log.json()))

const getFolder = Fx.gen<[folderId: FolderId]>({
  operation: "folders.get",
  kind: "server",
  fields: (folderId) => ({ folderId }),
})(function* (folderId) {
  const folder = yield* readFolder(folderId)
  yield* Log.info("Folder read", { teamId: folder.teamId })
  return folder
})

async function handleGetFolder(folderId: FolderId, userId: UserId): Promise<Response> {
  const exit = await Fx.runPromise(pipe(getFolder(folderId), Provide.layers(AppLive, CurrentActorLive(userId))))

  return Exit.match(exit, {
    Ok: (folder) => Response.json(folder),
    Err: (error) =>
      Data.match(error, {
        FolderNotFound: () => new Response("Folder not found", { status: 404 }),
        NotAMember: () => new Response("Forbidden", { status: 403 }),
        DatabaseFailed: () => new Response("Internal server error", { status: 500 }),
      }),
    Defect: (defect) => {
      console.error("folders.get defect", defect)
      return new Response("Internal server error", { status: 500 })
    },
    Interrupted: () => new Response("Service unavailable", { status: 503 }),
  })
}
```

Match every `Exit` at the edge, then every domain error inside `Err`. `Exit.match`, `Result.match`, and `Option.match` pass each handler the payload (`value`, `error`, `defect`, `fiberId`); `Data.match` on a tagged union passes the whole variant. Adding an error to the workflow makes this translation incomplete until it has a handler. Keep defects observable without exposing their contents to clients. Interruption is a separate runtime outcome, not a business error.

To recover from some errors and keep the rest, use `Data.matchPartial` inside `Result.orElse`. Handled tags leave the error type; a variant without a handler comes back as `Result.err(variant)`. Handler keys must name variants of the union.

```ts
const folder = Result.orElse(cached, (error) =>
  Data.matchPartial(error, { FolderNotFound: () => Result.ok(emptyFolder) }),
)
// cached: Result<Folder, FolderNotFound | NotAMember>
// folder: Result<Folder, NotAMember>
```

For a tagged union that is not an error, pass a third argument to receive the unhandled variants: `Data.matchPartial(state, { Loading: () => spinner }, (rest) => rest)` returns `spinner` or the other variants as they are. Write the handlers as an object literal: an object typed with only optional keys counts every key as handled.

Use `Fx.gen("folders.get")` when only a name is needed. The object form also accepts static `fields`. Use `Log.withFields` or `Trace.span` to wrap an existing effect. Name a merged graph with `Layer.merge` when the application reuses it; `Provide.layers` also accepts several layers directly. Inputs the layers do not provide themselves stay on the result as requirements, so an outer `Provide.service` or `Provide.layers` can supply them: `pipe(workflow, Provide.layers(ConfigFromPort), Provide.service(Port, 8080))`.

Without a tracer, spans still carry trace and span ids, so log events correlate. To export spans, implement `Trace.Tracer` and add `Trace.layer(tracer)` to the graph. In tests, `Trace.memory()` records each span's parent, attributes, events, and exit in `tracer.spans`. A span parents to the current span by default; pass `Trace.span(name, { parent })` with a remote `SpanContext` to continue an incoming trace, or `parent: "none"` to start a new one. `Trace.set(attributes)` sets attributes on the current span only, and `Trace.withAttributes` scopes attributes inherited by every span opened inside it.

### Add request fields after resolving a service

Use `Log.annotate(fields): Fx<void>` when actor or tenant fields become available during request-layer construction. Replace `CurrentActorLive` above with an effectful layer:

```ts
const CurrentActorLive = (userId: UserId) =>
  Layer.fx(
    CurrentActor,
    Fx.gen(function* () {
      yield* Log.annotate({ userId })
      return { userId }
    }),
  )
```

`getFolder` now includes `userId` alongside `folderId` on its explicit logs and both `fx.operation.started` and `fx.operation.completed`.

Annotations shallow-merge into the current runtime fields; later annotations win. Explicit event fields and nested operation fields override inherited fields. Leaving a runtime scope such as `Log.withFields` restores the previous fields on success, typed failure, defect, or interruption. Child fibers inherit a snapshot at fork time and cannot change their parent's fields.

Operation lifecycle events snapshot fields at operation start. Annotate before starting the workflow to include the fields on both events; annotating inside the workflow affects later explicit logs and new nested operations.

### Replace a service in tests

Supply another implementation of the same tags. The workflow runs unchanged, without a database, and a policy failure keeps its domain error.

```ts
import { expect, it } from "vitest"

const recipes: Folder = { id: v.parse(FolderId, "folder_1"), teamId: v.parse(TeamId, "team_1"), name: "Recipes" }

it("refuses a folder from a team the actor does not belong to", () => {
  const exit = Fx.runSync(
    pipe(
      readFolder(recipes.id),
      Provide.layers(
        CurrentActorLive(v.parse(UserId, "user_1")),
        Layer.ok(Folders, { getById: () => Fx.ok(recipes) }),
        Layer.ok(Teams, { isMember: (userId, teamId) => Fx.err(new NotAMember({ userId, teamId })) }),
      ),
    ),
  )

  expect(exit).toMatchObject({ _tag: "Err", error: { _tag: "NotAMember", teamId: "team_1" } })
})
```

`Fx.runSync` works because every stubbed service is synchronous. `Provide.service(tag, implementation)` supplies a single service without a layer.

### Keep one runtime for the application

`Runtime.open` builds the shared graph once. Each run gets its own fiber, log fields, spans, cancellation, and finalizers. Shared loggers, tracers, and services remain available until `close` finishes. Request-scoped layers are still provided per run.

```ts
import { Runtime } from "@understudy-build/fx"

const opened = await Runtime.open(AppLive)
if (opened._tag !== "Ok") throw new Error("Application startup failed", { cause: opened })
const runtime = opened.value

function runGetFolder(folderId: FolderId, userId: UserId, signal: AbortSignal) {
  return runtime.runPromise(pipe(getFolder(folderId), Provide.layers(CurrentActorLive(userId))), { signal })
}

// On the process termination signal:
await runtime.close({ drain: "10 seconds" })
```

`runFork` returns the existing Fiber handle and remains owned by the runtime even if the caller drops it. `close({ drain: "10 seconds" })` admits executions throughout that grace period, then interrupts pending roots and awaits their cleanup before releasing shared resources. Cleanup can outlast the grace period. Later close calls join the first; executions submitted after the deadline return Interrupted without running.

### Effect constructors

| Utility                                        | Use it for                                                             |
| ---------------------------------------------- | ---------------------------------------------------------------------- |
| `Fx.ok(value)`                                 | A successful value, also available as `Result.ok`.                     |
| `Fx.err(error)`                                | A typed failure that short-circuits when yielded.                      |
| `Fx.void`                                      | Succeed with nothing, for empty branches and finalizers.               |
| `Fx.sync(fn)`                                  | Run a synchronous function on each run; a throw becomes a defect.      |
| `Fx.try({ try, catch })`                       | Run a synchronous function on each run; map a throw to a domain error. |
| `Fx.promise(fn)`                               | Lift a promise; rejection becomes a defect.                            |
| `Fx.tryPromise({ try, catch })`                | Lift a promise; map rejection to a typed failure.                      |
| `Fx.sleep(duration)`                           | Wait for a `Duration.Input` such as `"200 millis"`; interruptible.     |
| `Fx.gen(generator)`                            | Compose effects; parameters make it a reusable factory.                |
| `Fx.forEach(items, f, { concurrency })`        | Run `f` per item and collect results in input order.                   |
| `Fx.forEachDiscard(items, f, { concurrency })` | Run `f` per item for its effects; keep no results.                     |
| `Fx.exit(fx)`                                  | Observe every outcome as a successful `Exit` within the current fiber. |
| `Fx.fromExit(exit)`                            | Replay a captured exit into the effect channel.                        |
| `Fx.retry(fx, schedule)`                       | Retry typed failures with an interruptible delay.                      |

The `Exit` module exposes constructors, guards, and matching helpers such as `Exit.ok`, `Exit.isErr`, and `Exit.match`. Yielding a `Result` inside `Fx.gen` also works: `Result.err` short-circuits like `Fx.err`, which is how a `Schema.decode` result enters a workflow.

### Fibers and cancellation

`Fx.runSync` and `Fx.runPromise` execute on a root fiber. `Fx.runFork` returns that fiber immediately. `Fx.runPromise(fx, { signal })` interrupts the run when the signal aborts and resolves `Interrupted` after finalizers finish; an already aborted signal never starts it. Inside an effect, `Fx.fork` creates an owned child and `Fx.forkDetached` creates an externally owned fiber.

```text
Root fiber -- fork ----------> owned child
     |
     `-- parent exits -------> interrupt unfinished owned child

Root fiber -- forkDetached --> detached fiber <-- await or interrupt -- caller / supervisor
```

Use `Fiber.join` when a child failure should re-enter the current error channel, and `Fiber.await` when you need its complete `Exit`. Prefer `fork`; use `forkDetached` only when another lifecycle owner will always await or interrupt it. `Fiber.interrupt` requests cancellation and waits for completion. Pending interruption is observed at `Fx.yieldNow` and interruptible async operations.

All three Fiber waits observe interruption of the waiting fiber. Interrupting an `await` or `join` waiter leaves a detached target running. The wait reports the waiter's interruption; if the target finishes first, `join` replays its `Exit`.

Own cleanup inside the workflow. This download keeps one controller alive across both the request and body consumption. A typed failure, defect, or interruption closes the generator and runs its `finally` block.

```ts
import { Data, Fx } from "@understudy-build/fx"

class DownloadFailed extends Data.TaggedError("DownloadFailed")<{ readonly cause: unknown }> {}

const download = Fx.gen(function* (url: string) {
  const controller = new AbortController()
  try {
    return yield* Fx.tryPromise({
      try: async () => {
        const response = await fetch(url, { signal: controller.signal })
        if (!response.ok) throw new Error(`Download failed: ${response.status}`)
        return response.blob()
      },
      catch: (cause) => new DownloadFailed({ cause }),
    })
  } finally {
    controller.abort()
  }
})
```

Interruption is masked during finalization so cleanup can finish. A failure in `finally` becomes a `FinalizationDefect` carrying the original exit. Use `Fx.ensuring` to attach cleanup to an existing effect, and `Fx.acquireUseRelease(acquire, { use, release })` when the resource lives only for one use:

```ts
const rows = Fx.acquireUseRelease(connect, {
  use: (db) => Fx.promise(() => db.query("select 1")),
  release: (db) => Fx.promise(() => db.end()),
})
```

## Schema

`Schema` decodes untrusted values at runtime boundaries. Fx owns its schemas, so you need no schema library. A `Schema<T, E>` decodes an `E` wire value into a `T` and encodes a `T` back into an `E`. For most schemas the two sides are the same type; `Schema.date()` is a `Schema<Date, string>`. Validation is pure and synchronous.

### Decode at a boundary

`Schema.decode(schema, input)` returns `Result<Schema.Type<S>, Schema.Error>`. Query strings carry text, so `Schema.coerce` first turns `"25"` into the number the schema expects.

```ts
import { Result, Schema } from "@understudy-build/fx"

const Page = Schema.object({
  limit: Schema.optional(Schema.pipe(Schema.number(), Schema.integer(), Schema.min(1), Schema.max(100)), {
    default: () => 20,
  }),
})

const url = new URL("https://example.com/products?limit=25")
const query = Schema.coerce(Page, Object.fromEntries(url.searchParams))

const response = Result.match(Schema.decode(Page, query), {
  Ok: ({ limit }) => Response.json({ limit }),
  Err: (error) => Response.json({ issues: error.issues }, { status: 400 }),
})
```

A missing `limit` decodes to 20. `Schema.Type<typeof Page>` is `{ readonly limit: number }` and `Schema.Encoded<typeof Page>` is `{ readonly limit?: number }`. Every function takes the schema first and returns a reusable function when you omit the value, so `Schema.decode(Page)` is a decoder you can keep.

`Schema.Error` (`_tag: "SchemaError"`) lists every issue, each with its `path`. Issues are data. They never hold the rejected value, so they are safe to return in a 400 body or to log:

| `_tag`       | Meaning                                                                     |
| ------------ | --------------------------------------------------------------------------- |
| `Mismatch`   | Wrong kind, or not an accepted literal: `expected`, `literals`, `received`  |
| `Missing`    | A required key is absent                                                    |
| `Unexpected` | An undeclared key, with `{ unknown: "reject" }`                             |
| `Check`      | A built-in check failed: `check` names it and `params` holds its bounds     |
| `Custom`     | A `Schema.check(name, predicate)` failed                                    |
| `Union`      | No union variant accepted the value: `variants` lists each variant's issues |

`Schema.message(issue)` describes an issue in English. For other languages or wording, match on `_tag` yourself. A check that throws is a bug, not a rejected value: `decode` rethrows it.

### Build schemas

```ts
import { Schema } from "@understudy-build/fx"

const User = Schema.object({
  id: Schema.pipe(Schema.string(), Schema.uuid()),
  email: Schema.pipe(Schema.string(), Schema.email(), Schema.brand("Email")),
  name: Schema.pipe(Schema.string(), Schema.minLength(1), Schema.maxLength(100)),
  nickname: Schema.optional(Schema.string()),
  manager: Schema.nullable(Schema.string()),
  role: Schema.optional(Schema.literal("admin", "member"), { default: () => "member" as const }),
  tags: Schema.array(Schema.string()),
  createdAt: Schema.date(),
})

const UserUpdate = Schema.partial(Schema.omit(User, ["id", "createdAt"]))
```

- Types: `string`, `number`, `boolean`, `null`, `undefined`, `unknown`, `literal(...values)`, `object`, `array`, `record(key, value)`, `union`, `optional`, `nullable`, `date`, `json(schema)`.
- Checks for `Schema.pipe`: `minLength`, `maxLength` and `length` (strings and arrays), `pattern`, `email`, `url`, `uuid`, `isoDate`, `isoDateTime`, `min`, `max`, `integer`, and `check(name, predicate)`.
- Other steps: `transform`, `brand` and `meta`.
- `pick`, `omit` and `partial` build new objects from an object's fields.

`object` strips keys it does not declare; pass `{ unknown: "reject" }` to report them, and `pick` and `omit` keep that choice. `optional` means the key may be absent; it does not accept `undefined`. With `{ default }`, decoding fills an absent key and `encode` writes it back. `partial` drops defaults, because an absent key in an update means "leave it unchanged". `number()` rejects `NaN` and `±Infinity`. `Schema.brand("Email")` brands the decoded type without changing the value.

### Transform and encode

A transform converts both ways. Both functions must be total: anything that can fail belongs in a check before the transform. Checks after a transform see the converted value.

```ts
const Cents = Schema.pipe(
  Schema.number(),
  Schema.min(0),
  Schema.transform({ decode: (euros) => Math.round(euros * 100), encode: (cents) => cents / 100 }),
)

Schema.decode(Cents, 12.5) // Ok(1250)
Schema.encode(Cents, 1250) // Ok(12.5)
```

`Schema.encode(schema, value)` validates the typed value with the same checks before converting it, so a value built with a cast cannot reach the wire. `Schema.date()` decodes an RFC 3339 date-time into a `Date` and encodes with `toISOString()`. `Schema.json(schema)` decodes JSON text through `schema`, which suits persisted strings such as `localStorage` entries.

### Unions, tagged values and structs

`Schema.tagged(tag, fields)` decodes to a frozen value that carries `_tag` on the wire and in memory. `Schema.union(...variants)` takes any schemas.

```ts
import { Data, Result, Schema } from "@understudy-build/fx"

const Card = Schema.tagged("Card", { last4: Schema.pipe(Schema.string(), Schema.length(4)) })
const Transfer = Schema.tagged("Transfer", { reference: Schema.string() })
const Payment = Schema.union(Card, Transfer)
type Payment = Schema.Type<typeof Payment>

const paymentLabel = (input: unknown) =>
  Result.match(Schema.decode(Payment, input), {
    Ok: (payment) =>
      Data.match(payment, {
        Card: ({ last4 }) => `Card ending in ${last4}`,
        Transfer: ({ reference }) => `Transfer ${reference}`,
      }),
    Err: () => "Invalid payment details",
  })
```

When every variant is an object with a literal key holding distinct values, such as `_tag` here or a `type` field, `union` dispatches on that key and reports issues from the matching variant only. Otherwise it tries variants in order and the first match wins.

Call a tagged schema with typed fields to build a value: `Card({ last4: "4242" })` returns the same `Result` as `decode`. `Card.equals(a, b)` and `Card.hash(value)` compare tagged values structurally. `Schema.struct(fields)` decodes to a frozen value without a tag, whose own `equals()` and `hash()` compare structurally:

```ts
const Filters = Schema.struct({ query: Schema.string(), page: Schema.pipe(Schema.number(), Schema.min(1)) })
type Filters = Schema.Type<typeof Filters>

const filtersChanged = (previous: Filters, input: unknown) =>
  Result.map(Schema.decode(Filters, input), (next) => !previous.equals(next))
```

Data values hold primitives, arrays and plain records only, so a `struct` or `tagged` field such as `Schema.date()` fails to type-check.

`Schema.error(ErrorClass, fields)` describes a `Data.TaggedError` class. The wire form is `{ _tag, ...fields }` and decoding builds an instance, so a decoded error can be yielded in `Fx.gen`:

```ts
class FolderNotFound extends Data.TaggedError("FolderNotFound")<{ readonly folderId: FolderId }> {}
const FolderNotFoundSchema = Schema.error(FolderNotFound, { folderId: FolderId })
```

### Guards

`Schema.is(schema, value)` checks a value in place. `Schema.refine(schema)` keeps the value's existing shape through higher-order APIs such as `items.filter(Schema.refine(Admin))`. Guards never run transforms, so they only accept schemas whose decoded type is their encoded type: `Schema.is(Schema.date(), value)` fails to type-check. For `struct` and `tagged` schemas, `is` also requires the value to be a Data value already.

### JSON Schema and string-encoded input

`Schema.jsonSchema(schema)` describes the wire side as JSON Schema 2020-12, the dialect OpenAPI 3.1 uses. Checks map to keywords (`minLength`, `format: "email"`, `minimum`, `type: "integer"`), and `Schema.meta({ title, description, examples })` adds annotations. Brands, transforms and custom checks emit nothing, and checks after a transform describe the decoded side, so they are left out.

`Schema.coerce(schema, raw)` prepares query strings, path parameters and headers for `decode`:

- A string converts only where the schema accepts a number or boolean and no string. In a `string | number` union, `"3"` stays a string.
- Numbers follow the JSON number grammar, so `""`, `" 1"` and `"0x10"` stay strings for `decode` to report.
- Booleans accept only `"true"` and `"false"`.
- A single value is wrapped in an array where the schema expects one, for repeated query keys.

`coerce` never fails. The schema stays wire-agnostic, so `Page` above also decodes a JSON body.

### Standard Schema

Schemas built with `Schema` implement [Standard Schema](https://standardschema.dev/) with English issue messages, so libraries that accept Standard Schemas can consume them. Functions in this package accept only `Schema` values.

## HTTP

`@understudy-build/fx/http` exports three namespaces: `Client` sends requests, `Server` serves routes as a fetch handler, and `Api` shares endpoint contracts between them. It imports nothing from `node:`, so it runs on Node, Bun, Deno, Workers and in the browser. `@understudy-build/fx/http/node` listens on Node.

### Send requests

`Client.layer` provides the client service over fetch. `Client.json` decodes a 2xx body through a schema:

```ts
import { Client } from "@understudy-build/fx/http"

const pollStatus = Fx.gen(function* (id: JobId) {
  const response = yield* Client.get(`/jobs/${id}`)
  return yield* Client.json(response, Status)
})
// Fx<Status, TransportError | StatusError | DecodeError, Client.Key>

const ApiClient = Client.layer({
  url: "https://api.example.com",
  headers: () =>
    Fx.gen(function* () {
      return { authorization: `Bearer ${yield* (yield* Session).token()}` }
    }),
  retry: Schedule.exponential({ retries: 3, baseDelay: Duration.millis(200) }),
})
```

- `headers` runs on every attempt, so a retried request gets a fresh token.
- `retry` covers transport errors and statuses 408, 429, 500, 502, 503 and 504, on `GET`, `HEAD`, `OPTIONS`, `PUT` and `DELETE` only. Pass `{ schedule, methods }` to retry other methods.
- `TransportError` means fetch rejected or the body could not be read. `StatusError` means a body reader saw a status outside 2xx and still holds the unread response. `DecodeError` means the body is not JSON or misses its schema.
- Each request opens a client span and sends `traceparent`. Interrupting the fiber aborts the request, including while a body is read.
- `fetch` replaces `globalThis.fetch`. Tests pass a fake, or `Server.handler(app, runtime)` to call a real app in-process.

### Serve routes

The request is a service. Handlers yield decoders and return a Web `Response`:

```ts
import { Server } from "@understudy-build/fx/http"

const getFolder = Server.get("/:folderId", (params) =>
  Fx.gen(function* () {
    const { folderId } = yield* Server.params(FolderParams, params)
    return Server.json(yield* readFolder(folderId), { schema: Folder })
  }),
)

const authenticated = Provide.layers(CurrentActorLive) // CurrentActorLive yields Server.Request

const app = pipe(
  Server.router([Server.prefix("/api/v1/folders", Server.use(authenticated, [getFolder]))]),
  Server.respond({
    FolderNotFound: () => Server.json({ message: "Folder not found" }, { status: 404 }),
    NotAMember: () => Server.empty(403),
    Unauthenticated: () => Server.empty(401),
    DatabaseFailed: () => Server.empty(500),
  }),
  Server.cors({ origin: ["https://planner.app"] }),
)

const fetch = Server.handler(app, runtime) // (request: Request) => Promise<Response>
```

- `Server.params(schema, params)` checks the schema's keys against the template. `Server.query`, `Server.headers` and `Server.params` coerce string values first, and a repeated query key becomes an array. `Server.body(schema, { limit })` reads JSON within 1 MiB by default; `Server.text()` reads the same cached bytes, for webhook signatures.
- Middleware is any function from an app to an app. `Server.use(middleware, routes)` wraps each route; `Provide.layers(...)` is one, so a request layer removes its services from the routes' requirements.
- `Server.router` matches static segments before params, runs `GET` for `HEAD`, and opens a server span named `{method} {template}` that continues an incoming `traceparent`.
- `Server.respond` needs a handler for every error tag. The built-in failures answer by default: `InvalidRequest` 400, `RouteNotFound` 404, `MethodNotAllowed` 405 with `Allow`, `PayloadTooLarge` 413, `UnsupportedMediaType` 415.
- `Server.handler` accepts only an app that cannot fail and a runtime that provides its services. It echoes or generates `x-request-id`, writes one `http.request.completed` line, answers a defect with 500 and an interruption with 503.

### Listen on Node

`Node.serve` is a layer. It takes the same app as `Server.handler`, so the `Server.cors` wrapper above answers preflights on Node too. `Layer.provide` builds the app's services first and releases them after the server:

```ts
import { Node } from "@understudy-build/fx/http/node"

const opened = await Runtime.open(pipe(Node.serve(app, { port: 4000, drain: "10 seconds" }), Layer.provide(AppLive)))
if (opened._tag !== "Ok") throw new Error("Startup failed", { cause: opened })
process.once("SIGTERM", () => void opened.value.close())
```

Closing the runtime stops accepting, lets in-flight requests finish within `drain`, interrupts the rest so they answer 503, then closes the listener. `Node.Address` holds the bound port; `port: 0` lets the OS pick. A port already taken fails `Runtime.open` with `ListenError`.

### Share contracts

An `Api` endpoint declares its parts, success and listed errors once. The server implements it, the client calls it, and `Api.openapi` documents it:

```ts
import { Api } from "@understudy-build/fx/http"

export const getFolder = Api.get("/api/v1/folders/:folderId", {
  params: FolderParams,
  success: Folder,
  errors: { FolderNotFound: { status: 404, schema: Schema.error(FolderNotFound, { folderId: FolderId }) } },
})

// Server
const getFolderRoute = Api.implement(getFolder, ({ params }) => readFolder(params.folderId))

// Client: Fx<Folder, FolderNotFound | TransportError | StatusError | DecodeError, Client.Key>
const folder = Api.call(getFolder, { params: { folderId } })

const document = Api.openapi([getFolder], { info: { title: "Planner API", version: "1.0.0" } })
```

- A listed error answers with its status and schema, even when middleware raised it, and `Api.call` decodes it back into the same tagged error. An error the contract does not list goes to `Server.respond`, and the client sees `StatusError`.
- `Server.router` rejects a contract that lists an error neither its handler nor its middleware raises.
- A contract owns its full path, because the client sends requests to it, so `Server.prefix` refuses contract routes.

## Brands and Data values

Use a brand when two values share a runtime representation but must not be mixed in types. A brand does not change the runtime value.

```ts
import { Brand, Result, Schema } from "@understudy-build/fx"

const InvoiceId = Brand.nominal("InvoiceId")<string>()
type InvoiceId = Brand.Infer<typeof InvoiceId>

// The database adapter owns this trusted construction.
const invoiceFromRow = (row: { readonly id: string; readonly total: number }) => ({
  ...row,
  id: InvoiceId.unsafeMake(row.id),
})

const Email = Brand.refined("Email", Schema.pipe(Schema.string(), Schema.email()))
type Email = Brand.Infer<typeof Email>

const parseContact = (form: FormData) =>
  Result.match(Email.parse(form.get("email")), {
    Ok: (email) => Response.json({ email }),
    Err: () => new Response("Invalid email", { status: 400 }),
  })
```

Use `Brand.nominal` when construction is trusted or validation varies by boundary; `refine` creates a boundary-specific parser. Use `Brand.refined` when one schema owns the canonical invariant. The schema's decoded type must be its encoded type. The returned helper owns `parse`, `is`, and `expect`, and `.schema` is the branded schema to use as an object field. Both helpers name their unchecked cast `unsafeMake`; use it only for values a trusted boundary already validated. Failed validation returns a `Brand.BrandError`, a tagged error carrying the rejected `value`, the first issue's English `message`, and every `Schema.Issue`.

Use `Data` when runtime values also need immutability, structural equality, hashing, or a discriminator.

```ts
import { Data } from "@understudy-build/fx"

const Filters = Data.struct({ search: "books", sort: "price" })
const sameFilters = Filters.equals(Data.struct({ search: "books", sort: "price" }))

const User = Data.tagged("User")<{ readonly id: string; readonly name: string }>()
const ada = User({ id: "user_123", name: "Ada" })
```

`Data.struct`, `Data.tagged`, `Data.tuple`, and `Data.array` recursively copy and freeze plain structural data. They do not validate untrusted input; use their `Schema` counterparts at runtime boundaries. Unsupported prototypes, functions, symbols, accessors, or cycles raise `Data.ContractError`.

## Functional utilities

Choose the type that matches the domain meaning:

| Type           | Meaning                     | Main operations                                                                        |
| -------------- | --------------------------- | -------------------------------------------------------------------------------------- |
| `Result<A, E>` | success or expected failure | `map`, `mapErr`, `mapBoth`, `flatMap`, `filter`, `all`, `match`, `fromTry`, `toOption` |
| `Option<A>`    | value or expected absence   | `map`, `flatMap`, `filter`, `all`, `match`, `fromNullable`, `toResult`, `toUndefined`  |

Use `Option` for expected absence and `Result` for invalid input. An optional search term can disappear after trimming; an invalid page limit should return an error, as in the schema example above.

```ts
import { Option, flow } from "@understudy-build/fx"

const searchTerm = flow(
  (raw: string | null) => Option.fromNullable(raw),
  Option.map((value) => value.trim()),
  Option.filter((value) => value.length > 0),
)

const searchLabel = flow(
  searchTerm,
  Option.match({
    Some: (term) => `Results for ${term}`,
    None: () => "All products",
  }),
)
```

`pipe(value, ...steps)` sends one value through a pipeline. `flow(...steps)` creates a reusable function. Most collection and sum-type helpers support both data-first calls and data-last calls designed for `pipe`.

Utility callbacks are synchronous. Promise values returned from mapping functions remain ordinary values, while chaining and tap callbacks reject Promise-returning functions. Use explicit Promise composition or `Fx` when operations must suspend.

Convert between the two at the point where absence becomes an error: `Option.toResult(option, { onNone })`, `Result.fromNullable(value, { onNull })`, and `Result.toOption(result)`. Every `match` returns the union of its handler return types. `filter` narrows with a type guard, and `unwrapOr(container, undefined)` widens the result to `A | undefined`.

`Result.fromTry(fn)` turns a throw into an `Err` holding a `Result.ThrownError`, a tagged error whose `cause` is the thrown value as it was thrown and whose `message` is the thrown `Error`'s message, or a description of any other thrown value. Pass `{ try, catch }` to map the throw to a domain error instead. A `catch` handler that throws is a bug: the throw escapes `fromTry`, and becomes a defect inside `Fx`.

```ts
import { Result } from "@understudy-build/fx"

const config = Result.fromTry(() => JSON.parse(raw) as unknown)
// => Result<unknown, Result.ThrownError>; config.error.cause is the SyntaxError
```

Yielding `Result.err` or `Option.none` inside `Fx.gen` short-circuits into the typed error channel.

## Other useful utilities

### Order

`Order` builds reusable comparators and returns new sorted arrays. Compose projections and tie-breakers instead of scattering inline `sort` callbacks.

```ts
import { Order } from "@understudy-build/fx"

type Document = { readonly title: string; readonly updatedAt: Date }

const byUpdatedAtDesc = Order.reverse(Order.by(Order.date, (doc: Document) => doc.updatedAt))
const byTitle = Order.by(Order.locale("en", { sensitivity: "base" }), (doc: Document) => doc.title)

const sortDocuments = Order.sortBy(byUpdatedAtDesc, byTitle)
```

Use `Order.string` for deterministic code-point ordering and `Order.locale` for user-facing text or numeric strings.

### Duration and Schedule

`Duration` is a finite, non-negative number of milliseconds behind a brand, so no consumer has to reject a negative delay. Use unit constructors such as `Duration.seconds(5)` for literals in code; they throw `Duration.InvalidError` on a negative or non-finite value. Decode input you do not control with `Duration.from`, which returns a `Result` instead of throwing:

```ts
import { Duration, Result } from "@understudy-build/fx"

const timeout = Duration.from(process.env.TIMEOUT ?? "30 seconds")
if (Result.isErr(timeout)) throw timeout.error // Duration.ParseError | Duration.InvalidError
```

Retry only the operation whose failures are retryable. Here, polling a job status is an idempotent read; decoding happens after retries so an invalid response is not requested again.

```ts
import { Data, Duration, Fx, Result, Schedule, Schema, pipe } from "@understudy-build/fx"

class PollFailed extends Data.TaggedError("PollFailed")<{ readonly cause: unknown }> {}
class InvalidStatus extends Data.TaggedError("InvalidStatus")<{ readonly cause: unknown }> {}
const Status = Schema.object({ state: Schema.literal("pending", "done") })

const policy = Schedule.exponential({
  retries: 3,
  baseDelay: Duration.millis(200),
  maxDelay: "2 seconds",
})

const pollStatus = Fx.gen(function* (url: string) {
  const response = yield* Fx.retry(
    Fx.tryPromise({
      try: (signal) => fetch(url, { signal }),
      catch: (cause) => new PollFailed({ cause }),
    }),
    policy,
  )
  if (!response.ok) return yield* new InvalidStatus({ cause: response.status })
  const payload: unknown = yield* Fx.tryPromise({
    try: () => response.json(),
    catch: (cause) => new InvalidStatus({ cause }),
  })
  return yield* pipe(
    Schema.decode(Status, payload),
    Result.mapErr((cause) => new InvalidStatus({ cause })),
  )
})
```

This retries network rejection, not HTTP errors or invalid payloads. `Fx.retry` retries every typed `Err` in the effect it wraps; keep validation and permanent domain failures outside that effect. Defects and interruptions are never retried, and pending delays are interruptible.

`retries` counts attempts after the first one, so `retries: 3` runs at most four. `Schedule.retries(n)` retries immediately; `Schedule.fixed({ retries, delay })` uses a constant delay. Avoid retrying writes unless the remote operation provides an idempotency contract.

### Queue

`Queue` is a standalone promise-based FIFO queue with concurrency, capacity, pausing, and an explicit close.

```ts
import { Queue } from "@understudy-build/fx"

async function uploadFiles(files: readonly File[]) {
  const uploads = Queue.make({ capacity: 100, concurrency: 4 })
  try {
    return await Promise.allSettled(
      files.map((file) =>
        uploads.enqueue(async (signal) => {
          const response = await fetch("/uploads", { method: "POST", body: file, signal })
          if (!response.ok) throw new Error(`Upload failed: ${response.status}`)
          return file.name
        }),
      ),
    )
  } finally {
    await uploads.close()
  }
}
```

Each upload has a settled result, so one failure does not hide successful uploads. Past `capacity` waiting tasks, `enqueue` waits for room. `close()` refuses new tasks and finishes accepted ones; `abort(reason)` rejects waiting tasks with `Queue.AbortedError` and aborts running tasks' signals. Both resolve once nothing runs. `queue.state` reports `Open`, `Paused`, `Closing`, `Aborting`, or `Closed`, and `queue.running` and `queue.waiting` count tasks.

### Predicates

`Predicate` composes boolean tests and type refinements without losing narrowing information.

```ts
import { Predicate } from "@understudy-build/fx"

const canPublish = Predicate.and<{ readonly role: string; readonly suspended: boolean }>(
  (user) => user.role === "editor" || user.role === "admin",
  (user) => !user.suspended,
)
```

The main combinators are `not`, `and`, and `or`; `every`, `any`, and `noneOf` lift an element predicate to arrays. Pass type guards to `and`, `or`, or `not` and the result is a type guard: `Predicate.or(isString, isNumber)` narrows to `string | number`. `contains` ignores case by default; pass `{ case: "sensitive" }` for exact substring matching.

### Multithreading

`Multithread` runs self-contained CPU-heavy callbacks in worker threads. Install its optional runtime dependency first:

```bash
pnpm add multithreading
```

`Multithread.fn` turns a worker body into a task, `(input) => Fx`. Each run of that `Fx` starts fresh work in a worker, so `Fx.retry` re-runs it. Tasks require the `Multithread.Pool` service; `Multithread.layer` provides it for its scope and shuts the pool down when the last scope using it closes.

```ts
import { Fx, Multithread, Provide, Schema } from "@understudy-build/fx"

const Empty = Schema.tagged("Empty", {})

const countWords = Multithread.fn(
  (text: string, ctx) => {
    const counts: Record<string, number> = {}
    for (const word of text.toLowerCase().match(/\p{L}+/gu) ?? []) {
      if (ctx.cancelled()) break
      counts[word] = (counts[word] ?? 0) + 1
    }
    return Object.keys(counts).length === 0 ? ctx.fail({ _tag: "Empty" }) : counts
  },
  { error: Empty },
)

const countBatch = (documents: readonly string[]) =>
  Provide.layers(Multithread.layer({ maxWorkers: 4 }))(Fx.forEach(documents, countWords, { concurrency: 4 }))
```

The worker runs from its source in another thread: it cannot use outer bindings or imports, and it takes one input plus an optional `ctx`. Return `ctx.fail(data)` for a typed failure; the `error` schema decodes that data on the main thread. A throw, a failure that does not match the schema, or a worker that cannot start fails with `Multithread.WorkerError`.

- `Multithread.map(items, worker, { concurrency })` runs a worker over each item and keeps input order. `concurrency` defaults to the pool's `maxWorkers`.
- `Multithread.race([a, b])` settles with the first effect to finish and interrupts the rest. `Multithread.firstSuccess([a, b])` waits for the first success and fails with `AllFailedError` if none succeed.
- Inputs are copied into the worker. `Multithread.transfer(buffer)` moves the buffer instead; the caller's copy is detached.
- Interrupting the calling fiber returns at once. The worker keeps running until it next checks `ctx.cancelled()`, and its result is discarded.
- The runtime keeps one pool per process. Layers with the same `maxWorkers` share it; a different value fails with `ConflictError`. A missing `multithreading` package or `SharedArrayBuffer` fails the layer with `UnavailableError`.

Small jobs may be slower in workers because startup and serialization dominate.

## Coming from `@nicolastoulemont/std`

This package was published as `@nicolastoulemont/std` up to 0.28.0. Replace `@nicolastoulemont/std` with `@understudy-build/fx` in imports, including subpaths such as `@understudy-build/fx/schema`. The `fastify` adapter is not part of this package.

## Licence

MIT
