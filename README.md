# @understudy-build/fx

`@understudy-build/fx` is a small functional toolkit for TypeScript applications. Its core is a typed effect system, extremely inspired by [Effect.ts](https://effect.website) and built to tinker with its concepts and patterns.

```bash
pnpm add @understudy-build/fx
```

## Effect system

`Fx<A, E, R>` describes a computation that:

- succeeds with `A`
- fails with a typed domain error `E`
- requires services identified by `R`

Building an `Fx` does not run it. Provide every requirement, then run it with `Fx.runSync` or `Fx.runPromise`; both return an `Exit`.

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

Workflows receive domain values decoded at the edge (see [Schema](#schema)), and branded IDs keep a `UserId` from passing as a `FolderId`.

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

A generator with parameters becomes a reusable factory such as `getFolderById`. `Data.TaggedError` builds native errors with a stable `_tag` to match on, and keeps their message, cause and stack.

### Compose services into a workflow

Group a domain's effects behind a service tag. Its key is the service identity, so libraries should namespace it (`"@acme/db/Pool"`).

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

Yielding a tag returns its implementation and adds its key to the requirements, so the compiler collects every error and service `readFolder` needs. `CurrentActor` is request-scoped: the edge provides it per call.

Use `Layer.ok` for a fixed service and `Layer.fx` when building it is an effect. A resource built with `Fx.acquireRelease` is released when the program finishes, however it ends:

```ts
const DbLive = Layer.fx(
  Db,
  Fx.acquireRelease(connect, (db) => Fx.promise(() => db.end())),
)
```

Acquisition and registration of the release are uninterruptible, so an opened connection is always closed.

When a layer must build after a whole graph and release before it, like a server that drains while its database stays open, use `Layer.provide`:

```ts
const ServerLive = pipe(Node.serve(app, { port: 4000 }), Layer.provide(AppLive))
```

### Run at the application edge

Provide the layers, run, and translate every outcome. `Provide.layers` resolves the graph by service key, regardless of layer order, and the terminal only accepts an effect whose requirements have all been provided.

A named operation opens a trace span with log fields that nested operations inherit. Install loggers at the edge with the other layers.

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

Match every `Exit` at the edge, then every domain error inside `Err`, so a new error fails the build until it has a handler. Interruption is a runtime outcome, not a business error.

To recover from some errors and keep the rest, use `Data.matchPartial` inside `Result.orElse`. Handled tags leave the error type.

```ts
const folder = Result.orElse(cached, (error) =>
  Data.matchPartial(error, { FolderNotFound: () => Result.ok(emptyFolder) }),
)
// cached: Result<Folder, FolderNotFound | NotAMember>
// folder: Result<Folder, NotAMember>
```

For a tagged union that is not an error, a third argument receives the unhandled variants.

`Fx.gen("folders.get")` names an operation without fields, and `Log.withFields` or `Trace.span` wrap an existing effect. Requirements the layers don't provide stay on the result for an outer `Provide` to supply.

Spans carry trace and span ids even without a tracer, so logs correlate. Add `Trace.layer(tracer)` to export them, or `Trace.memory()` to inspect them in tests.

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

Annotations merge into the current fields and are restored when the scope exits, however it ends. Child fibers get a snapshot and cannot change their parent's fields.

Lifecycle events snapshot fields when the operation starts, so annotate before it starts to include them on both events.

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

`Runtime.open` builds the shared graph once, and each run gets its own fiber, log fields, spans and cancellation. Request-scoped layers are still provided per run.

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

The runtime owns every fiber it starts. `close({ drain })` lets running work finish within the grace period, interrupts the rest, then releases shared resources.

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

Yielding a `Result` inside `Fx.gen` works too: `Result.err` short-circuits like `Fx.err`, which is how a `Schema.decode` result enters a workflow.

### Fibers and cancellation

Every run executes on a root fiber, and `Fx.runPromise(fx, { signal })` interrupts it when the signal aborts. Inside an effect, `Fx.fork` creates an owned child and `Fx.forkDetached` an externally owned fiber.

```text
Root fiber -- fork ----------> owned child
     |
     `-- parent exits -------> interrupt unfinished owned child

Root fiber -- forkDetached --> detached fiber <-- await or interrupt -- caller / supervisor
```

`Fiber.join` re-raises a child's failure and `Fiber.await` returns its full `Exit`. Prefer `fork` unless another owner will always await or interrupt the fiber.

Interrupting a waiter leaves a detached target running.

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

Cleanup runs with interruption masked, and a failing `finally` becomes a `FinalizationDefect`. For a resource used once, `Fx.acquireUseRelease` pairs it with its release:

```ts
const rows = Fx.acquireUseRelease(connect, {
  use: (db) => Fx.promise(() => db.query("select 1")),
  release: (db) => Fx.promise(() => db.end()),
})
```

## Schema

`Schema` decodes untrusted values at runtime boundaries and encodes them back, with no schema library needed. A `Schema<T, E>` maps an `E` wire value to a `T`, like `Schema.date()` from a string to a `Date`.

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

Absent optional keys take their default. Every function takes the schema first and returns a reusable function when you omit the value, so `Schema.decode(Page)` is a decoder.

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

`object` strips undeclared keys unless you pass `{ unknown: "reject" }`, and `optional` means the key may be absent, not `undefined`. Brands change the type, not the value.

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

`Schema.encode` runs the same checks before converting, so a value built with a cast cannot reach the wire. `Schema.json(schema)` decodes JSON text such as `localStorage` entries.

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

`union` dispatches on a shared literal key such as `_tag` when every variant has one. Otherwise the first matching variant wins.

A tagged schema is also a constructor, `Card({ last4: "4242" })`, and its values compare structurally. `Schema.struct` does the same without a tag:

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

`Schema.is` checks a value in place and `Schema.refine` returns a guard for APIs like `items.filter`. Guards never run transforms, so they reject schemas whose decoded and encoded types differ.

### JSON Schema and string-encoded input

`Schema.jsonSchema(schema)` describes the wire side as JSON Schema 2020-12, the OpenAPI 3.1 dialect. `Schema.meta` adds titles, descriptions and examples.

`Schema.coerce(schema, raw)` prepares query strings, path parameters and headers for `decode`:

- A string converts only where the schema accepts a number or boolean and no string. In a `string | number` union, `"3"` stays a string.
- Numbers follow the JSON number grammar, so `""`, `" 1"` and `"0x10"` stay strings for `decode` to report.
- Booleans accept only `"true"` and `"false"`.
- A single value is wrapped in an array where the schema expects one, for repeated query keys.

`coerce` never fails. The schema stays wire-agnostic, so `Page` above also decodes a JSON body.

### Standard Schema

Schemas implement [Standard Schema](https://standardschema.dev/), so libraries that accept Standard Schemas can use them.

## HTTP

`@understudy-build/fx/http` has three namespaces: `Client` sends requests, `Server` serves routes, and `Api` shares contracts between them. It runs on any fetch host, and `@understudy-build/fx/http/node` listens on Node.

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

- `Server.params`, `Server.query`, `Server.headers` and `Server.body` decode request parts, coercing string values first.
- Middleware is any function from an app to an app. `Server.use(middleware, routes)` wraps each route; `Provide.layers(...)` is one, so a request layer removes its services from the routes' requirements.
- `Server.router` matches static segments before params, runs `GET` for `HEAD`, and opens a server span named `{method} {template}` that continues an incoming `traceparent`.
- `Server.respond` needs a handler for every error tag. Built-in failures such as `RouteNotFound` answer with their usual status.
- `Server.handler` accepts only an app that cannot fail. It sets `x-request-id`, logs each request, and answers a defect with 500 and an interruption with 503.

### Listen on Node

`Node.serve` is a layer that serves the same app. `Layer.provide` builds the app's services first and releases them after the server:

```ts
import { Node } from "@understudy-build/fx/http/node"

const opened = await Runtime.open(pipe(Node.serve(app, { port: 4000, drain: "10 seconds" }), Layer.provide(AppLive)))
if (opened._tag !== "Ok") throw new Error("Startup failed", { cause: opened })
process.once("SIGTERM", () => void opened.value.close())
```

Closing the runtime stops accepting, lets in-flight requests finish within `drain`, then closes the listener. `port: 0` lets the OS pick, and `Node.Address` holds the bound port.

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

- A listed error answers with its status and schema, and `Api.call` decodes it back into the same tagged error. Unlisted errors go to `Server.respond`.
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

Use `Brand.nominal` when a trusted boundary constructs the value, and `Brand.refined` when one schema owns the invariant. `unsafeMake` skips validation, so keep it for values already validated.

Use `Data` when runtime values also need immutability, structural equality, hashing, or a discriminator.

```ts
import { Data } from "@understudy-build/fx"

const Filters = Data.struct({ search: "books", sort: "price" })
const sameFilters = Filters.equals(Data.struct({ search: "books", sort: "price" }))

const User = Data.tagged("User")<{ readonly id: string; readonly name: string }>()
const ada = User({ id: "user_123", name: "Ada" })
```

`Data` values are recursively copied and frozen. They do not validate input, so use their `Schema` counterparts at boundaries.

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

Utility callbacks are synchronous. Use `Fx` when an operation must suspend.

Convert between the two where absence becomes an error, with `Option.toResult`, `Result.fromNullable` and `Result.toOption`.

`Result.fromTry(fn)` turns a throw into an `Err` whose `Result.ThrownError` keeps the thrown value as its `cause`. Pass `{ try, catch }` to map it to a domain error.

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

`Duration` is a branded, finite, non-negative number of milliseconds. Use constructors such as `Duration.seconds(5)` in code, and `Duration.from` for input, which returns a `Result`:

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

This retries network failures only, so keep validation and permanent failures outside the effect `Fx.retry` wraps. Defects and interruptions are never retried.

`retries` counts attempts after the first, so `retries: 3` runs at most four. Avoid retrying writes unless the remote operation is idempotent.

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

Each upload settles on its own, so one failure does not hide the others. `close()` finishes accepted tasks and `abort(reason)` cancels them.

### Predicates

`Predicate` composes boolean tests and type refinements without losing narrowing information.

```ts
import { Predicate } from "@understudy-build/fx"

const canPublish = Predicate.and<{ readonly role: string; readonly suspended: boolean }>(
  (user) => user.role === "editor" || user.role === "admin",
  (user) => !user.suspended,
)
```

Combine predicates with `not`, `and` and `or`. Type guards stay type guards, so `Predicate.or(isString, isNumber)` narrows to `string | number`.

### Multithreading

`Multithread` runs self-contained CPU-heavy callbacks in worker threads. Install its optional runtime dependency first:

```bash
pnpm add multithreading
```

`Multithread.fn` turns a worker body into a task that returns an `Fx`. `Multithread.layer` provides the worker pool and shuts it down when the last scope using it closes.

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

The worker body runs in another thread, so it cannot use outer bindings or imports. `ctx.fail(data)` returns a typed failure that the `error` schema decodes.

- `Multithread.map(items, worker, { concurrency })` runs a worker over each item and keeps input order. `concurrency` defaults to the pool's `maxWorkers`.
- `Multithread.race([a, b])` settles with the first effect to finish and interrupts the rest. `Multithread.firstSuccess([a, b])` waits for the first success and fails with `AllFailedError` if none succeed.
- Inputs are copied into the worker. `Multithread.transfer(buffer)` moves the buffer instead; the caller's copy is detached.
- Interrupting the calling fiber returns at once. The worker keeps running until it next checks `ctx.cancelled()`, and its result is discarded.
- Layers with the same `maxWorkers` share one pool per process. A missing `multithreading` package fails the layer with `UnavailableError`.

Small jobs may be slower in workers because startup and serialization dominate.

## Coming from `@nicolastoulemont/std`

This package was published as `@nicolastoulemont/std` up to 0.28.0. Replace that name with `@understudy-build/fx` in imports; the `fastify` adapter is gone.

## Licence

MIT
