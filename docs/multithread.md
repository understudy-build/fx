# Worker threads

`Multithread` offloads self-contained CPU-heavy functions to worker threads via the optional `multithreading` peer dependency and `SharedArrayBuffer`.

```bash
pnpm add multithreading
```

## Run a worker task

`Multithread.fn` turns a worker body into `(input) => Fx`. Provide the worker pool with `Multithread.layer({ maxWorkers })`.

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

const exit = await Fx.runPromise(Provide.layers(Multithread.layer({ maxWorkers: 4 }))(countWords("hello world hello")))
// => { _tag: "Ok", value: { hello: 2, world: 1 } }
```

- Worker bodies are serialized to source and rebuilt in the worker thread, so they cannot reference outer closures or imports.
- Return `ctx.fail(data)` inside the worker and pass `{ error: schema }` to decode typed failures on the main thread. Throwing inside the worker, returning `ctx.fail` without an `error` schema, or failing schema decoding yields `Multithread.WorkerError`.
- Interrupting the calling fiber returns immediately; the worker continues until it checks `ctx.cancelled()`, and its result is discarded.
- `ctx.runtime` exposes a read-only snapshot of `fiberId`, `logFields`, and `trace` context from the calling fiber.

## Parallel maps, racing, and zero-copy transfers

```ts
import { Fx, Multithread, Provide } from "@understudy-build/fx"

const totals = Multithread.map(["alpha beta", "gamma"], (text: string) => text.split(/\s+/u).length)

const checksum = Multithread.fn((bytes: Uint8Array) => bytes.reduce((acc, byte) => (acc + byte) % 256, 0))
const transferred = checksum(Multithread.transfer(new Uint8Array([10, 20, 30])))

const parse = Multithread.fn((raw: string) => JSON.parse(raw) as unknown)
const firstValid = Multithread.firstSuccess([parse("{bad"), parse('{"ok":true}')])

const program = Fx.gen(function* () {
  const counts = yield* totals
  const digest = yield* transferred
  const parsed = yield* firstValid
  return { counts, digest, parsed }
})

const exit = await Fx.runPromise(Provide.layers(Multithread.layer({ maxWorkers: 2 }))(program))
```

- `Multithread.map(items, worker, { concurrency, error })` preserves input order, defaults `concurrency` to the pool's `maxWorkers`, and interrupts remaining items on the first failure.
- `Multithread.transfer(buffer)` moves a transferable buffer instead of copying it. The caller's copy is detached (`byteLength === 0`), so avoid retrying an effect built with a transferred buffer.
- `Multithread.race(effects)` settles with the first finished effect (success or failure) and interrupts the rest.
- `Multithread.firstSuccess(effects)` settles with the first `Ok`, interrupts the rest, or fails with `Multithread.AllFailedError` containing every error in input order. A defect or interruption settles immediately.

## Pool lifecycle and errors

- `Multithread.layer` keeps one worker pool per process. Concurrent scopes with the same `maxWorkers` share it, and the last scope to close shuts it down.
- Small jobs can be slower in workers because startup and serialization dominate.

| Error                          | Cause                                                                               |
| ------------------------------ | ----------------------------------------------------------------------------------- |
| `Multithread.UnavailableError` | Optional `multithreading` package or `SharedArrayBuffer` is unavailable             |
| `Multithread.ConflictError`    | An active pool already runs with a different `maxWorkers`                           |
| `Multithread.PoolError`        | The underlying `multithreading` runtime refused to initialize                       |
| `Multithread.WorkerError`      | Worker threw, failed to start, or returned a failure that did not match `{ error }` |
| `Multithread.AllFailedError`   | Every effect passed to `Multithread.firstSuccess` failed with `Err`                 |
