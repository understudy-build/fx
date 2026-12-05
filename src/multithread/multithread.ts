/**
 * Run self-contained CPU-heavy functions in worker threads, built on the
 * optional `multithreading` runtime.
 *
 * **Mental model**
 * - `fn(worker)` turns a worker body into `(input) => Fx`. Every run of that
 *   `Fx` starts fresh work in a worker, so `Fx.retry` re-runs the worker.
 * - Workers need the `Multithread.Pool` service, provided by `layer`.
 * - Interrupting the calling fiber returns at once. The worker keeps running
 *   until it next checks `ctx.cancelled()`; its result is discarded.
 *
 * **Common tasks**
 * - Define a worker task with `Multithread.fn`.
 * - Process a collection with `Multithread.map`.
 * - Pick the first settled or first successful run with `race` / `firstSuccess`.
 * - Move a large buffer instead of copying it with `Multithread.transfer`.
 *
 * **Gotchas**
 * - Requires the optional `multithreading` peer dependency and `SharedArrayBuffer`.
 * - The worker is serialized to source: it cannot use outer bindings or imports.
 * - Inputs are copied into the worker; worker output is decoded on the main thread.
 *
 * **Quickstart**
 *
 * @example
 * ```ts
 * import { Fx, Multithread, Provide } from "@understudy-build/fx"
 *
 * const upper = Multithread.fn((text: string) => text.toUpperCase())
 *
 * const exit = await Fx.runPromise(Provide.layers(Multithread.layer({ maxWorkers: 2 }))(upper("hello")))
 * // => { _tag: "Ok", value: "HELLO" }
 * ```
 *
 * @module
 */
import { forEach } from "../fx/foreach.ts"
import { makeFx } from "../fx/fx.make.ts"
import { forkFiber, interruptibleAsync, replayExit } from "../fx/fx.runtime.ts"
import type { RuntimeFiber, RuntimeState } from "../fx/fx.runtime.ts"
import type { ErrorOf, Fx, RequirementsOf, ValueOf } from "../fx/fx.types.ts"
import * as Layer from "../layer/layer.ts"
import { err, ok } from "../result/result.ts"
import type { Result } from "../result/result.types.ts"
import { decode as decodeWith } from "../schema/schema.ts"
import type { Any } from "../schema/schema.types.ts"
import { Tag as ScopeTag } from "../scope/scope.ts"
import type * as Scope from "../scope/scope.ts"
import * as Service from "../service/service.ts"
import { AllFailedError, ConflictError, PoolError, UnavailableError, WorkerError } from "./multithread.errors.ts"
import type {
  ErrorInput,
  ErrorOutput,
  Input,
  MapOptions,
  Options,
  Snapshot,
  Transfer,
  Transferable,
  Value,
  Worker,
} from "./multithread.types.ts"

export { AllFailedError, ConflictError, PoolError, UnavailableError, WorkerError } from "./multithread.errors.ts"
export type {
  Ctx,
  ErrorInput,
  ErrorOutput,
  Failure,
  Input,
  MapOptions,
  Options,
  Snapshot,
  Transfer,
  Transferable,
  Value,
  Worker,
} from "./multithread.types.ts"

/* oxlint-disable no-unsafe-type-assertion -- Worker input and output cross a serialization boundary; the envelope is checked before values are typed. */

/** The subset of the `multithreading` runtime this module drives. */
type Runtime = {
  initRuntime(config: { maxWorkers: number }): void
  shutdown(): void
  move(...args: unknown[]): unknown
  spawn(payload: unknown, fn: (...args: unknown[]) => unknown): { join(): Promise<Joined> }
}

type Joined = { readonly ok: boolean; readonly value?: unknown; readonly error?: unknown }

/** Data a worker run sends back. Built by the entrypoint below, checked before use. */
type Envelope =
  | { readonly _tag: "Done"; readonly value: unknown }
  | { readonly _tag: "Fail"; readonly error: unknown }
  | { readonly _tag: "Throw"; readonly cause: unknown }

const runtimeKey: unique symbol = Symbol("@understudy-build/fx/Multithread/runtime")

/**
 * A lease on the process worker pool. Only `layer` builds one.
 */
export type Pool = {
  readonly maxWorkers: number
  readonly [runtimeKey]: Runtime
}

/**
 * Service tag for the worker pool. `fn`, `map`, `race` and `firstSuccess` over
 * worker tasks require it; provide it with `layer`.
 *
 * @example
 * ```ts
 * import { Fx, Multithread } from "@understudy-build/fx"
 *
 * const workers = Fx.gen(function* () {
 *   return (yield* Multithread.Pool).maxWorkers
 * })
 * // => Fx<number, never, "@understudy-build/fx/Multithread">
 * ```
 */
export const Pool = Service.tag<Pool>()("@understudy-build/fx/Multithread")

class Transferred<T extends Transferable> {
  constructor(readonly value: T) {}
}

/**
 * Mark a buffer so the worker takes its memory instead of a copy.
 *
 * Inputs are copied by default. A transferred buffer is detached in the caller:
 * its `byteLength` becomes `0`, so a retried run receives an empty buffer.
 *
 * @example
 * ```ts
 * import { Multithread } from "@understudy-build/fx"
 *
 * const sum = Multithread.fn((bytes: Uint8Array) => bytes.reduce((total, byte) => total + byte, 0))
 * const run = sum(Multithread.transfer(new Uint8Array([1, 2, 3])))
 * // => Fx<number, Multithread.WorkerError, "@understudy-build/fx/Multithread">
 * ```
 */
export const transfer = <T extends Transferable>(value: T): Transfer<T> =>
  new Transferred(value) as unknown as Transfer<T>

// ============================================================================
// Runtime and pool lifecycle
// ============================================================================

let runtimeImport: Promise<Runtime> | undefined

const load = (): Promise<Result<Runtime, UnavailableError>> => {
  runtimeImport ??= import("multithreading") as Promise<Runtime>
  return runtimeImport.then(
    (runtime) => ok(runtime),
    (cause: unknown) =>
      err(
        new UnavailableError({
          missing: "multithreading",
          message: 'Optional peer dependency "multithreading" is not installed.',
          cause,
        }),
      ),
  )
}

/**
 * The library keeps one worker pool per process. Layers share it and the last
 * release shuts it down.
 */
let active: { readonly maxWorkers: number; leases: number } | undefined

const acquire = (runtime: Runtime, maxWorkers: number): Result<void, PoolError | ConflictError> => {
  if (active !== undefined) {
    if (active.maxWorkers !== maxWorkers) {
      return err(
        new ConflictError({
          message: `A worker pool with maxWorkers ${active.maxWorkers} is already running; requested ${maxWorkers}.`,
          requested: maxWorkers,
          active: active.maxWorkers,
        }),
      )
    }
    active.leases += 1
    return ok(undefined)
  }
  try {
    runtime.initRuntime({ maxWorkers })
  } catch (cause) {
    return err(new PoolError({ message: "The multithreading runtime refused to start its worker pool.", cause }))
  }
  active = { maxWorkers, leases: 1 }
  return ok(undefined)
}

const release = (runtime: Runtime): void => {
  if (active === undefined) return
  active.leases -= 1
  if (active.leases > 0) return
  active = undefined
  runtime.shutdown()
}

const fromResult = <A, E>(result: Result<A, E>): Fx<A, E> =>
  makeFx<A, E>(function* () {
    if (result._tag === "Err") {
      yield result.error
      throw new Error("Unreachable: Fx runtime should short-circuit on a yielded error.")
    }
    return result.value
  })

/**
 * Provide the worker pool for the layer's scope.
 *
 * Layers with the same `maxWorkers` share the process pool; the last scope to
 * close shuts it down. A different `maxWorkers` fails with `ConflictError`.
 *
 * @example
 * ```ts
 * import { Fx, Multithread, Provide } from "@understudy-build/fx"
 *
 * const double = Multithread.fn((n: number) => n * 2)
 * const exit = await Fx.runPromise(Provide.layers(Multithread.layer({ maxWorkers: 2 }))(double(21)))
 * // => { _tag: "Ok", value: 42 }
 * ```
 */
export const layer = (options: {
  readonly maxWorkers: number
}): Layer.Layer<Service.Key<typeof Pool>, UnavailableError | PoolError | ConflictError> => {
  const { maxWorkers } = options
  if (!Number.isInteger(maxWorkers) || maxWorkers < 1) {
    throw new RangeError(`Multithread.layer expects maxWorkers to be a positive integer, got ${maxWorkers}.`)
  }
  return Layer.fx(
    Pool,
    makeFx<Pool, UnavailableError | PoolError | ConflictError, Scope.Key>(function* () {
      if (typeof SharedArrayBuffer !== "function") {
        return yield* new UnavailableError({
          missing: "SharedArrayBuffer",
          message: "SharedArrayBuffer is unavailable, so workers cannot observe cancellation.",
        })
      }
      const runtime = yield* interruptibleAsync(load, () => undefined)
      yield* fromResult(acquire(runtime, maxWorkers))
      const scope = yield* ScopeTag
      yield* scope.addFinalizer(() =>
        // oxlint-disable-next-line require-yield
        makeFx(function* () {
          release(runtime)
        }),
      )
      const pool: Pool = { maxWorkers, [runtimeKey]: runtime }
      return pool
    }),
  )
}

// ============================================================================
// Worker runs
// ============================================================================

type Entrypoint = (...args: unknown[]) => unknown

const entrypoints = new WeakMap<object, Entrypoint>()

/**
 * Wrap the worker source in a function the runtime ships to the worker. Only
 * this function's own source crosses the boundary, so everything it needs is
 * declared inside it.
 */
const entrypoint = <I, R, F>(worker: Worker<I, R, F>): Entrypoint => {
  const cached = entrypoints.get(worker)
  if (cached !== undefined) return cached

  // oxlint-disable-next-line typescript-eslint/no-implied-eval -- The worker is rebuilt from its source inside the worker thread.
  const factory = new Function(`
return async function (__std_envelope, __std_moved) {
  const __std_signal = __std_envelope.signal
  class __StdFailure {
    constructor(error) {
      this.error = error
    }
  }
  const __std_ctx = {
    runtime: __std_envelope.runtime,
    cancelled: () => Atomics.load(__std_signal, 0) === 1,
    fail: (error) => new __StdFailure(error),
  }
  const __std_input = __std_envelope.moved ? __std_moved : __std_envelope.input
  try {
    const __std_value = await (${worker.toString()})(__std_input, __std_ctx)
    return __std_value instanceof __StdFailure
      ? { _tag: "Fail", error: __std_value.error }
      : { _tag: "Done", value: __std_value }
  } catch (cause) {
    return {
      _tag: "Throw",
      cause: cause instanceof Error ? { name: cause.name, message: cause.message, stack: cause.stack } : cause,
    }
  }
}
`) as () => Entrypoint

  const built = factory()
  entrypoints.set(worker, built)
  return built
}

const isSpanContext = (
  value: unknown,
): value is { readonly traceId: string; readonly spanId: string; readonly traceFlags?: number } =>
  typeof value === "object" &&
  value !== null &&
  "traceId" in value &&
  typeof value.traceId === "string" &&
  "spanId" in value &&
  typeof value.spanId === "string"

const traceOf = (span: unknown): Snapshot["trace"] => {
  const context = typeof span === "object" && span !== null && "context" in span ? span.context : span
  if (!isSpanContext(context)) return undefined
  return {
    traceId: context.traceId,
    spanId: context.spanId,
    ...(context.traceFlags === undefined ? {} : { traceFlags: context.traceFlags }),
  }
}

const snapshot = (state: RuntimeState): Snapshot => ({
  fiberId: state.fiberId,
  logFields: { ...state.logFields },
  trace: traceOf(state.currentSpan),
})

/**
 * `multithreading` finds the caller's file by parsing `new Error().stack`
 * (`getCallerLocation` in `multithreading/src/lib/caller_location.js`, 0.3.x).
 * A host that installs `Error.prepareStackTrace` (vitest, source-map tooling)
 * changes that format, and the parse fails. Spawn with the engine's default
 * format and restore the host's hook in `finally`.
 *
 * `spawn` is synchronous and only posts the task to a worker, so no other code
 * runs while the hook is cleared. Re-check this when upgrading `multithreading`:
 * the test "spawns under a host Error.prepareStackTrace" pins the behaviour.
 */
const spawn = (runtime: Runtime, payload: unknown, fn: Entrypoint): ReturnType<Runtime["spawn"]> => {
  const prepare: unknown = Reflect.get(Error, "prepareStackTrace")
  Reflect.set(Error, "prepareStackTrace", undefined)
  try {
    return runtime.spawn(payload, fn)
  } finally {
    Reflect.set(Error, "prepareStackTrace", prepare)
  }
}

const isEnvelope = (value: unknown): value is Envelope => {
  if (typeof value !== "object" || value === null || !("_tag" in value)) return false
  switch (value._tag) {
    case "Done":
      return "value" in value
    case "Fail":
      return "error" in value
    case "Throw":
      return "cause" in value
    default:
      return false
  }
}

const messageOf = (cause: unknown, fallback: string): string =>
  typeof cause === "object" && cause !== null && "message" in cause && typeof cause.message === "string"
    ? cause.message
    : fallback

type Decode<E> = ((value: unknown) => Result<E, unknown>) | undefined

const settle = <A, E>(joined: Joined, decode: Decode<E>): Result<A, E | WorkerError> => {
  if (!joined.ok) {
    return err(new WorkerError({ message: messageOf(joined.error, "The worker failed."), cause: joined.error }))
  }
  const envelope = joined.value
  if (!isEnvelope(envelope)) {
    return err(new WorkerError({ message: "The worker returned an unrecognized result.", cause: envelope }))
  }
  switch (envelope._tag) {
    case "Done":
      return ok(envelope.value as A)
    case "Throw":
      return err(new WorkerError({ message: messageOf(envelope.cause, "The worker threw."), cause: envelope.cause }))
    case "Fail": {
      if (decode === undefined) {
        return err(
          new WorkerError({
            message: "The worker failed without an error schema to decode it.",
            cause: envelope.error,
          }),
        )
      }
      const decoded = decode(envelope.error)
      return decoded._tag === "Ok"
        ? err(decoded.value)
        : err(new WorkerError({ message: "The worker failure did not match the error schema.", cause: decoded.error }))
    }
  }
}

const run = <A, E>(
  entry: Entrypoint,
  input: unknown,
  decode: Decode<E>,
): Fx<A, E | WorkerError, Service.Key<typeof Pool>> =>
  makeFx<A, E | WorkerError, Service.Key<typeof Pool>>(function* () {
    const runtime = (yield* Pool)[runtimeKey]
    const signal = new Int32Array(new SharedArrayBuffer(Int32Array.BYTES_PER_ELEMENT))

    return yield* interruptibleAsync<A, E | WorkerError>(
      async (state) => {
        // Interrupted before the run started: the runtime discards this result.
        if (Atomics.load(signal, 0) === 1) return err(new WorkerError({ message: "The run was interrupted." }))

        const runtimeSnapshot = snapshot(state)
        // The envelope nests the signal and a copy of the input; a transferred
        // value goes top level, where the runtime moves its memory.
        const payload =
          input instanceof Transferred
            ? runtime.move({ signal, runtime: runtimeSnapshot, moved: true }, input.value)
            : runtime.move({ signal, runtime: runtimeSnapshot, input })

        let handle: ReturnType<Runtime["spawn"]>
        try {
          handle = spawn(runtime, payload, entry)
        } catch (cause) {
          return err(new WorkerError({ message: messageOf(cause, "The worker could not start."), cause }))
        }
        return settle<A, E>(await handle.join(), decode)
      },
      () => {
        Atomics.store(signal, 0, 1)
      },
    )
  })

/**
 * Turn a worker body into a task: `(input) => Fx`.
 *
 * The worker takes one input and an optional `ctx`. It runs in another thread
 * from its source, so it must be self-contained. Each run of the returned `Fx`
 * starts fresh work. Return `ctx.fail(data)` for a typed failure; the
 * `error` schema decodes that data on the main thread.
 *
 * @example
 * ```ts
 * import { Fx, Multithread, Provide, Schema } from "@understudy-build/fx"
 *
 * const Odd = Schema.tagged("Odd", { value: Schema.number() })
 *
 * const half = Multithread.fn(
 *   (n: number, ctx) => (n % 2 === 0 ? n / 2 : ctx.fail({ _tag: "Odd", value: n })),
 *   { error: Odd },
 * )
 *
 * const exit = await Fx.runPromise(Provide.layers(Multithread.layer({ maxWorkers: 2 }))(half(3)))
 * // => { _tag: "Err", error: { _tag: "Odd", value: 3 } }
 * ```
 */
export const fn = <I = void, R = unknown, S extends Any = never>(
  worker: Worker<I, R, ErrorInput<S>>,
  options?: Options<S>,
): ((input: Input<I>) => Fx<Value<R>, ErrorOutput<S> | WorkerError, Service.Key<typeof Pool>>) => {
  const entry = entrypoint(worker)
  const schema = options?.error
  const decode = (schema === undefined ? undefined : decodeWith(schema)) as Decode<ErrorOutput<S>>
  return (input) => run<Value<R>, ErrorOutput<S>>(entry, input, decode)
}

/**
 * Run a worker over each item in parallel and collect the results in order.
 *
 * `concurrency` defaults to the pool's `maxWorkers`. The first failure
 * interrupts the remaining items.
 *
 * @example
 * ```ts
 * import { Fx, Multithread, Provide } from "@understudy-build/fx"
 *
 * const squares = Multithread.map([1, 2, 3], (n: number) => n * n)
 * const exit = await Fx.runPromise(Provide.layers(Multithread.layer({ maxWorkers: 2 }))(squares))
 * // => { _tag: "Ok", value: [1, 4, 9] }
 * ```
 */
export const map = <I, R, S extends Any = never>(
  items: Iterable<Input<I>>,
  worker: Worker<I, R, ErrorInput<S>>,
  options?: MapOptions<S>,
): Fx<ReadonlyArray<Value<R>>, ErrorOutput<S> | WorkerError, Service.Key<typeof Pool>> => {
  const task = fn<I, R, S>(worker, options)
  return makeFx(function* () {
    const concurrency = options?.concurrency ?? (yield* Pool).maxWorkers
    return yield* forEach(items, (item) => task(item), { concurrency })
  })
}

// ============================================================================
// Selection
// ============================================================================

type Effects = readonly [Fx<unknown, unknown, unknown>, ...Array<Fx<unknown, unknown, unknown>>]

type Exit<A, E> = Awaited<ReturnType<RuntimeFiber<A, E>["await"]>>

/**
 * Fork every effect, then wait until `pick` accepts an exit. The rest are
 * interrupted before the selection settles; interrupting the caller
 * interrupts all of them.
 */
const select = <A, E, B, F>(
  effects: Effects,
  pick: (exits: ReadonlyArray<Exit<A, E> | undefined>, index: number) => Exit<B, F> | undefined,
): Fx<B, F, unknown> =>
  makeFx<B, F, unknown>(function* () {
    if (effects.length === 0) throw new TypeError("Multithread selection expects at least one effect.")
    const fibers: Array<RuntimeFiber<A, E>> = []
    for (const effect of effects) fibers.push(yield* forkFiber(effect as Fx<A, E, unknown>, false))

    const exit = yield* interruptibleAsync<Exit<B, F>, never>(
      async () => {
        const exits: Array<Exit<A, E> | undefined> = Array.from({ length: fibers.length })
        const pending = new Map(fibers.map((fiber, index) => [index, fiber.await().then((done) => ({ index, done }))]))
        while (pending.size > 0) {
          // oxlint-disable-next-line no-await-in-loop -- The selection settles one exit at a time.
          const { index, done } = await Promise.race(pending.values())
          pending.delete(index)
          exits[index] = done
          const picked = pick(exits, index)
          if (picked !== undefined) {
            // oxlint-disable-next-line no-await-in-loop -- Losers stop before the selection settles.
            await Promise.all([...pending.keys()].map((other) => fibers[other]!.interrupt()))
            return ok(picked)
          }
        }
        throw new Error("Unreachable: selection settles once every exit is known.")
      },
      () => {
        for (const fiber of fibers) void fiber.interrupt()
      },
    )
    return yield* replayExit(exit)
  })

/**
 * Settle with the first effect to finish, success or failure, and interrupt
 * the rest.
 *
 * @example
 * ```ts
 * import { Fx, Multithread } from "@understudy-build/fx"
 *
 * const sleep = Multithread.fn(async (ms: number) => {
 *   await new Promise((resolve) => setTimeout(resolve, ms))
 *   return ms
 * })
 *
 * const fastest = Multithread.race([sleep(50), sleep(5)])
 * // => Fx<number, Multithread.WorkerError, "@understudy-build/fx/Multithread">, Ok 5 when run
 * ```
 */
export const race = <const T extends Effects>(
  effects: T,
): Fx<ValueOf<T[number]>, ErrorOf<T[number]>, RequirementsOf<T[number]>> =>
  select(effects, (exits, index) => exits[index]) as Fx<
    ValueOf<T[number]>,
    ErrorOf<T[number]>,
    RequirementsOf<T[number]>
  >

/**
 * Settle with the first effect to succeed and interrupt the rest. If every
 * effect fails, fail with `AllFailedError` holding the errors in input order.
 * A defect or interruption settles at once.
 *
 * @example
 * ```ts
 * import { Fx, Multithread } from "@understudy-build/fx"
 *
 * const parse = Multithread.fn((text: string) => JSON.parse(text) as unknown)
 *
 * const first = Multithread.firstSuccess([parse("{"), parse("[1]")])
 * // => Ok [1] when run; AllFailedError if both throw
 * ```
 */
export const firstSuccess = <const T extends Effects>(
  effects: T,
): Fx<ValueOf<T[number]>, AllFailedError<ErrorOf<T[number]>>, RequirementsOf<T[number]>> =>
  select(effects, (exits, index) => {
    const exit = exits[index]!
    if (exit._tag !== "Err") return exit
    if (exits.some((other) => other === undefined)) return undefined
    const errors = exits.map((other) => (other as { readonly error: unknown }).error)
    return { _tag: "Err", error: new AllFailedError({ errors }) }
  }) as Fx<ValueOf<T[number]>, AllFailedError<ErrorOf<T[number]>>, RequirementsOf<T[number]>>

/* oxlint-enable no-unsafe-type-assertion */
