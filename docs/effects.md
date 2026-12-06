# Effects, layers, and runtime

`Fx<A, E, R>` models a computation that succeeds with `A`, fails with a typed domain error `E`, and requires services identified by `R`. Building an `Fx` does not run it; provide all requirements, then execute it with `Fx.runPromise`, `Fx.runSync`, `Fx.runFork`, or a long-lived `Runtime`.

```mermaid
flowchart LR
  Build["Fx.gen"] -->|"Provide.layers / Runtime.open"| Run["runSync / runPromise / runFork"]
  Run --> Ok["Ok (value)"]
  Run -.->|"domain error"| Err["Err (error)"]
  Run -.->|"unhandled throw"| Defect["Defect"]
  Run -.->|"signal / Fiber.interrupt"| Interrupted["Interrupted"]
```

## Channels: defects vs domain errors

Choose the constructor that matches whether a throw or rejection is a bug (`Defect`) or an expected failure (`Err`):

| Constructor                     | Throw / rejection | Use when                                   |
| ------------------------------- | ----------------- | ------------------------------------------ |
| `Fx.sync(fn)`                   | `Exit.Defect`     | Throwing is a bug (for example `Date.now`) |
| `Fx.try({ try, catch })`        | `Exit.Err`        | Sync throw maps to a domain error          |
| `Fx.promise(fn)`                | `Exit.Defect`     | Rejection is unexpected                    |
| `Fx.tryPromise({ try, catch })` | `Exit.Err`        | Rejection maps to a domain error           |

Inside `Fx.gen`:

- Yielding a `Data.TaggedError` instance (`yield* new FolderNotFound({ folderId })`), a `Result.err`, or `Option.none()` short-circuits into `Err` (`Option.none()` fails with `Option.NoSuchElementError`).
- A generator with parameters returns a reusable factory function: `Fx.gen(function* (id: string) { ... })` has type `(id: string) => Fx<...>`.
- Use `Fx.exit(fx)` to observe all four `Exit` outcomes as a value inside the current fiber, and `Fx.fromExit(exit)` to replay a captured `Exit`.

```ts
import { Data, Exit, Fx } from "@understudy-build/fx"

class ConfigReadFailed extends Data.TaggedError("ConfigReadFailed")<{ readonly cause: unknown }> {}

const parseJson = Fx.gen(function* (raw: string) {
  return yield* Fx.try({
    try: () => JSON.parse(raw) as unknown,
    catch: (cause) => new ConfigReadFailed({ cause }),
  })
})

const exit = Fx.runSync(parseJson("{invalid"))
// => { _tag: "Err", error: ConfigReadFailed }
const ok = Exit.isErr(exit)
```

`Fx.runSync` produces an `Fx.AsyncBoundaryError` defect if execution reaches suspended work (`Fx.promise`, `Fx.tryPromise`, `Fx.sleep`, or an async fiber).

## Services, layers, and scopes

A `Service.tag` identifies a dependency by its literal string key at both compile time and runtime. Libraries should namespace keys (for example `"@acme/db/Pool"`) so unrelated services never collide.

```ts
import { Data, Fx, Layer, Service } from "@understudy-build/fx"

class DatabaseFailed extends Data.TaggedError("DatabaseFailed")<{ readonly cause: unknown }> {}
class NotAMember extends Data.TaggedError("NotAMember")<{ readonly userId: string; readonly teamId: string }> {}

type Pool = {
  readonly query: (sql: string, params: ReadonlyArray<unknown>) => Promise<ReadonlyArray<unknown>>
  readonly end: () => Promise<void>
}
declare function connectPool(): Promise<Pool>

const Db = Service.tag<Pool>()("@acme/db/Pool")
const Teams = Service.tag<{
  readonly assertMember: (userId: string, teamId: string) => Fx.Fx<void, NotAMember | DatabaseFailed>
}>()("Teams")

const DbLive = Layer.fx(
  Db,
  Fx.acquireRelease(
    Fx.tryPromise({ try: () => connectPool(), catch: (cause) => new DatabaseFailed({ cause }) }),
    (db) => Fx.promise(() => db.end()),
  ),
)

const TeamsLive = Layer.fx(
  Teams,
  Fx.gen(function* () {
    const db = yield* Db
    return {
      assertMember: Fx.gen(function* (userId: string, teamId: string) {
        const rows = yield* Fx.tryPromise({
          try: () => db.query("select 1 from memberships where user_id = $1 and team_id = $2", [userId, teamId]),
          catch: (cause) => new DatabaseFailed({ cause }),
        })
        if (rows.length === 0) return yield* new NotAMember({ userId, teamId })
      }),
    }
  }),
)

const AppLive = Layer.merge(TeamsLive, DbLive)
```

- `Layer.merge` and `Provide.layers` resolve sibling inputs by service key regardless of argument order. Each layer instance builds at most once per graph.
- Structural graph bugs (`MissingDependency`, `Cycle`, `DuplicateProvider`, `InvalidLayer`) surface as `Layer.LayerGraphError` defects.
- `Layer.fx` supplies a `Scope` to its builder. Resources registered with `Fx.acquireRelease` or `scope.addFinalizer` acquire and register uninterruptibly, then run finalizers in LIFO order when the graph scope closes on any exit.
- Use `Layer.provide(dependencies)` when one layer must start after a graph and release before it (for example an HTTP server draining while the database pool stays open). `Layer.provide` exposes only the outer layer's outputs.
- Requirements not satisfied by `Provide.layers` stay on the resulting `Fx` so an outer `Provide.layers` or `Provide.service` can supply per-request services.

### Replacing services in tests

Provide alternate layers for the same tags. Use `Provide.service` for a single tag without wrapping it in a layer, and `Fx.runSync` when every stub is synchronous.

```ts
import { Data, Fx, Layer, Provide, Service, pipe } from "@understudy-build/fx"
import { expect, it } from "vitest"

class NotAMember extends Data.TaggedError("NotAMember")<{ readonly userId: string; readonly teamId: string }> {}

const CurrentActor = Service.tag<{ readonly userId: string }>()("CurrentActor")
const Teams = Service.tag<{
  readonly assertMember: (userId: string, teamId: string) => Fx.Fx<void, NotAMember>
}>()("Teams")

it("rejects users outside the team", () => {
  const check = Fx.gen(function* () {
    const { userId } = yield* CurrentActor
    yield* (yield* Teams).assertMember(userId, "team_1")
  })

  const exit = Fx.runSync(
    pipe(
      check,
      Provide.service(CurrentActor, { userId: "user_1" }),
      Provide.layers(
        Layer.ok(Teams, {
          assertMember: (userId, teamId) => Fx.err(new NotAMember({ userId, teamId })),
        }),
      ),
    ),
  )

  expect(exit).toMatchObject({ _tag: "Err", error: { _tag: "NotAMember", teamId: "team_1" } })
})
```

## Long-lived application runtime

`Provide.layers` builds and closes its scope on every run. Use `Runtime.open` to build shared layers once and run isolated request fibers against them.

```ts
import { Exit, Fx, Layer, Provide, Runtime, Service, pipe } from "@understudy-build/fx"

const CurrentActor = Service.tag<{ readonly userId: string }>()("CurrentActor")
const Teams = Service.tag<{ readonly isMember: (userId: string, teamId: string) => Fx.Fx<boolean> }>()("Teams")

const AppLive = Layer.ok(Teams, { isMember: () => Fx.ok(true) })

const runtime = Exit.getOrThrow(await Runtime.open(AppLive))

function checkAccess(userId: string, teamId: string, signal: AbortSignal) {
  const work = Fx.gen(function* () {
    return yield* (yield* Teams).isMember(userId, teamId)
  })
  return runtime.runPromise(pipe(work, Provide.service(CurrentActor, { userId })), { signal })
}

// On SIGTERM:
await runtime.close({ drain: "10 seconds" })
```

- If startup fails partway through `Runtime.open`, every already-acquired resource is released before returning the non-`Ok` `Exit`.
- Each `runtime.runPromise` or `runtime.runFork` starts an isolated root fiber with its own log fields, trace spans, and cancellation.
- `runtime.close({ drain })` defaults `drain` to `0`. During `drain`, in-flight fibers keep running until the deadline; anything still running is interrupted, then shared resources release. New runs started after closing begins return an `Interrupted` exit immediately.

## Concurrency, fibers, and cleanup

- `Fx.forEach(items, fn, { concurrency })` and `Fx.forEachDiscard` collect results in input order and interrupt remaining items on the first failure. `concurrency` defaults to `"unbounded"`; `{ concurrency: 1 }` runs sequentially inline on the current fiber.
- `Fx.fork` creates an owned child fiber: when the parent exits, unfinished children are interrupted before the parent settles. `Fx.forkDetached` creates an externally owned fiber that survives parent exit.
- `Fiber.join` re-raises a child's `Err` or `Defect`; `Fiber.await` returns its full `Exit`. Interrupting a waiter leaves a detached target running.
- Interruption is cooperative at `Fx.yieldNow()`, `Fx.sleep()`, and interruptible async boundaries. `Fx.promise` and `Fx.tryPromise` pass an `AbortSignal` that aborts on interruption.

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

A typed failure, defect, or interruption closes the generator and runs `finally` with interruption masked. A failing finalizer produces an `Exit.FinalizationDefect` defect carrying both the original exit and finalizer defects.

For a single-use resource outside a layer, pair acquisition and release with `Fx.acquireUseRelease` (or `Fx.ensuring` when you only need a finalizer receiving the `Exit`):

```ts
import { Fx } from "@understudy-build/fx"

type Conn = { readonly query: (sql: string) => Promise<ReadonlyArray<unknown>>; readonly end: () => Promise<void> }
declare const connect: Fx.Fx<Conn>

const rows = Fx.acquireUseRelease(connect, {
  use: (conn) => Fx.promise(() => conn.query("select 1")),
  release: (conn) => Fx.promise(() => conn.end()),
})
```

## Retries and durations

`Duration` is a branded, finite, non-negative number of milliseconds.

- Unit constructors (`Duration.millis`, `seconds`, `minutes`, `hours`, `days`, `weeks`) are for code literals and throw `Duration.InvalidError` on negative or non-finite numbers.
- `Duration.parse("30 seconds")` and `Duration.from(input)` decode untrusted input and return `Result<Duration, Duration.ParseError | Duration.InvalidError>`. Compact forms like `"30s"` are rejected; only fixed-size units (`milli`/`millis` through `week`/`weeks`) are supported.

```ts
import { Data, Duration, Fx, Schedule } from "@understudy-build/fx"

class UpstreamFailed extends Data.TaggedError("UpstreamFailed")<{ readonly cause: unknown }> {}

const policy = Schedule.exponential({
  retries: 3,
  baseDelay: Duration.millis(200),
  maxDelay: "2 seconds",
})

const fetchReport = (url: string) =>
  Fx.retry(
    Fx.tryPromise({
      try: (signal) => fetch(url, { signal }),
      catch: (cause) => new UpstreamFailed({ cause }),
    }),
    policy,
  )
```

- `Schedule.retries(n)`, `Schedule.fixed({ retries, delay })`, and `Schedule.exponential({ retries, baseDelay, factor, maxDelay })` count attempts _after_ the first (`retries: 3` runs up to 4 times). `factor` defaults to `2`.
- `Fx.retry` retries typed `Err` failures only, never defects or interruptions. Keep response decoding and permanent validation errors outside `Fx.retry`, and avoid retrying non-idempotent writes.

## Partial error recovery

Use `Data.matchPartial` inside `Result.orElse` to recover from specific tagged errors while removing handled tags from the remaining union. For non-error tagged unions, pass a third fallback function receiving the unhandled variants.

```ts
import { Data, Result } from "@understudy-build/fx"

type Folder = { readonly id: string; readonly name: string }
class FolderNotFound extends Data.TaggedError("FolderNotFound")<{ readonly folderId: string }> {}
class NotAMember extends Data.TaggedError("NotAMember")<{ readonly teamId: string }> {}

const withFallback = (
  cached: Result.Result<Folder, FolderNotFound | NotAMember>,
  emptyFolder: Folder,
): Result.Result<Folder, NotAMember> =>
  Result.orElse(cached, (error) => Data.matchPartial(error, { FolderNotFound: () => Result.ok(emptyFolder) }))
```
