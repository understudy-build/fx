# Worker threads

`@understudy-build/fx/worker` runs CPU-heavy tasks and typed `Fx` / `Stream` modules in worker threads with zero external dependencies.

- `@understudy-build/fx/worker` exports `Worker` (inline tasks, module worker contracts, Web Worker layers, and in-process test layers; zero `node:*` imports).
- `@understudy-build/fx/worker/node` exports `NodeWorker` backed by `node:worker_threads`.

## Run an inline worker task

`Worker.fn` turns a self-contained worker body into `(input) => Fx`. Provide a scoped worker pool with `NodeWorker.pool`, `Worker.webPool`, or `Worker.inlinePool`.

```ts
import { Data, Fx, Provide, Schema } from "@understudy-build/fx"
import { Worker } from "@understudy-build/fx/worker"
import { NodeWorker } from "@understudy-build/fx/worker/node"

class Empty extends Data.TaggedError("Empty") {}
const EmptySchema = Schema.error(Empty, {})

const countWords = Worker.fn(
  (text: string, ctx) => {
    const counts: Record<string, number> = {}
    for (const word of text.toLowerCase().match(/\p{L}+/gu) ?? []) {
      if (ctx.cancelled()) break
      counts[word] = (counts[word] ?? 0) + 1
    }
    return Object.keys(counts).length === 0 ? ctx.fail({ _tag: "Empty" }) : counts
  },
  { error: EmptySchema },
)

const exit = await Fx.runPromise(
  Provide.layers(NodeWorker.pool({ maxWorkers: 4, drain: "5 seconds" }))(countWords("hello world hello")),
)
// => { _tag: "Ok", value: { hello: 2, world: 1 } }
```

- Inline worker bodies are serialized to source and compiled once per worker slot, so they cannot reference outer closures or imports.
- Return `ctx.fail(data)` inside the worker and pass `{ error: schema }` to decode typed failures on the main thread. Pass `{ output: schema }` to decode the return value on the main thread.
- `ctx.cancelled()` checks cancellation synchronously through `SharedArrayBuffer` when available (and falls back to `ctx.signal.aborted`). `ctx.signal` is a standard `AbortSignal` for async worker operations.
- Set `onInterrupt: "terminate"` on the pool or on a task to terminate stuck synchronous loops immediately and spawn a fresh replacement worker.
- `ctx.runtime` exposes a read-only snapshot of `fiberId`, `logFields`, and `trace` context from the calling fiber.

## Parallel maps, streams, and zero-copy transfers

```ts
import { Fx, Provide, Stream, pipe } from "@understudy-build/fx"
import { Worker } from "@understudy-build/fx/worker"
import { NodeWorker } from "@understudy-build/fx/worker/node"

const totals = Worker.map(["alpha beta", "gamma"], (text: string) => text.split(/\s+/u).length)

const invert = Worker.fn((job: { readonly pixels: Uint8Array; readonly delta: number }, ctx) => {
  for (let i = 0; i < job.pixels.length; i += 1) job.pixels[i] = (job.pixels[i]! + job.delta) % 256
  return ctx.transfer(job.pixels)
})

const pixels = new Uint8Array([10, 20, 30])
const inverted = invert(Worker.transfer({ pixels, delta: 5 }, [pixels]))

const hash = Worker.fn((text: string) => text.length)
const streamed = pipe(
  Stream.fromIterable(["one", "two", "three"]),
  Stream.mapFx(hash, { concurrency: 2 }),
  Stream.runCollect,
)

const program = Fx.gen(function* () {
  const counts = yield* totals
  const out = yield* inverted
  const lengths = yield* streamed
  return { counts, out, lengths }
})

const exit = await Fx.runPromise(Provide.layers(NodeWorker.pool({ maxWorkers: 2 }))(program))
```

- `Worker.map(items, fn, { concurrency, error, output, onInterrupt })` preserves input order, defaults `concurrency` to `pool.maxWorkers`, and interrupts remaining items on the first failure.
- `Worker.transfer(buffer)` and `Worker.transfer(value, buffers)` move buffers without copying; `ctx.transfer(...)` transfers buffers back from the worker. Transferred buffers are detached in the sender (`byteLength === 0`).
- Use `Stream.mapFx(workerFn, { concurrency })` to process unbounded streams through a worker pool with pull backpressure.
- Use `Fx.race` and `Fx.firstSuccess` to race worker effects or any other `Fx`.

## Module workers (`Fx` and `Stream` across threads)

For CPU work that imports packages or needs thread-local initialization (WASM, parsers, native bindings), define a shared contract with `Worker.define`. The contract is a yieldable `Service.Tag`.

```ts
import { Data, Fx, Layer, Option, Provide, Schema, Stream, pipe } from "@understudy-build/fx"
import { Worker } from "@understudy-build/fx/worker"
import { NodeWorker } from "@understudy-build/fx/worker/node"

class InvalidWidth extends Data.TaggedError("InvalidWidth")<{ readonly width: number }> {}
const InvalidWidthSchema = Schema.error(InvalidWidth, { width: Schema.number() })

const Images = Worker.define("@acme/Images", {
  resize: Worker.call({
    input: Worker.clone<{ readonly bytes: Uint8Array; readonly width: number }>(),
    output: Worker.clone<Uint8Array>(),
    error: InvalidWidthSchema,
  }),
  tiles: Worker.stream({
    input: Worker.clone<Uint8Array>(),
    chunk: Schema.number(),
    error: InvalidWidthSchema,
  }),
})

// In the worker entrypoint file:
// NodeWorker.serve(Images, { layer: WasmLive, handlers })
const handlers = {
  resize: ({ bytes, width }: { readonly bytes: Uint8Array; readonly width: number }) =>
    Fx.gen(function* () {
      if (width <= 0) return yield* new InvalidWidth({ width })
      return Worker.transfer(new Uint8Array(bytes))
    }),
  tiles: (bytes: Uint8Array) =>
    Stream.unfold(0, (i) =>
      Fx.sync(() => (i >= bytes.length ? Option.none() : Option.some([bytes[i]!, i + 1] as const))),
    ),
}

// On the main thread (production uses NodeWorker.layer(Images, { url, maxWorkers: 4 })):
const program = Fx.gen(function* () {
  const images = yield* Images
  const resized = yield* images.resize({ bytes: new Uint8Array([1, 2, 3]), width: 32 })
  const firstTwo = yield* pipe(images.tiles(resized), Stream.take(2), Stream.runCollect)
  return { resized, firstTwo }
})

const exit = await Fx.runPromise(Provide.layers(Worker.inlineLayer(Images, { handlers }))(program))
void Layer.ok(Images, { resize: () => Fx.ok(new Uint8Array()), tiles: () => Stream.empty })
void NodeWorker.layer
```

- Use `Worker.clone<T>()` for structured-clone channels (`Uint8Array`, `ArrayBuffer`, plain objects) and `Schema` for validated or transformed channels.
- Inside `NodeWorker.serve` / `Worker.serveWeb`, handlers are ordinary `Fx` / `Stream` functions. Optional `layer` builds once per worker thread and releases cleanly on pool shutdown.
- `Worker.inlinePool()` and `Worker.inlineLayer(contract, options)` run tasks and module workers in-process with `structuredClone` and schema codecs for fast tests without spawning threads.

## Pool lifecycle and errors

Every pool is scoped to its `Layer`: multiple pools with different sizes and options coexist cleanly.

| Error                     | Cause                                                                                                                                                                                                           |
| ------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Worker.WorkerError`      | Worker threw (`"thrown"`), crashed (`"crashed"`), failed to start (`"start"`), failed schema encoding/decoding (`"decode"`), refused non-cloneable data (`"clone"`), or ran against a closed pool (`"closed"`). |
| `Worker.UnavailableError` | Global `Worker` constructor is missing when using `Worker.webPool` or `Worker.webLayer`.                                                                                                                        |
