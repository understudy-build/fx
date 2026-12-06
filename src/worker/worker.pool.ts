import { from as durationFrom, toMillis as durationToMillis } from "../duration/duration.ts"
import type { Input as DurationInput } from "../duration/duration.ts"
import { makeFx, sync as fxSync } from "../fx/fx.make.ts"
import { getRuntimeState, interruptibleAsync } from "../fx/fx.runtime.ts"
import type { RuntimeState } from "../fx/fx.runtime.ts"
import { promise as fxPromise } from "../fx/fx.ts"
import type { Fx } from "../fx/fx.types.ts"
import * as Layer from "../layer/layer.ts"
import type { Layer as LayerType } from "../layer/layer.types.ts"
import { err as resultErr, ok as resultOk } from "../result/result.ts"
import type { Result } from "../result/result.types.ts"
import { Tag as ScopeTag } from "../scope/scope.ts"
import type * as Scope from "../scope/scope.ts"
import * as Service from "../service/service.ts"
import * as Stream from "../stream/stream.ts"
import type { AsyncEmit, Stream as StreamType } from "../stream/stream.types.ts"
import type { SpanContext } from "../trace/trace.ts"
import { WorkerError } from "./worker.errors.ts"
import { isWorkerToMain, messageOf } from "./worker.protocol.ts"
import type { MainToWorker } from "./worker.protocol.ts"
import type {
  Driver,
  DriverEntry,
  DriverHandle,
  OnInterrupt,
  Pool,
  PoolInternal,
  PoolOptions,
  PoolStats,
  Snapshot,
} from "./worker.types.ts"
import { poolKey } from "./worker.types.ts"

/* oxlint-disable no-unsafe-type-assertion -- Values crossing postMessage are checked by protocol tag and optional Schema decoders before typing. */

type DecodeResult<T> = { readonly _tag: "Ok"; readonly value: T } | { readonly _tag: "Err"; readonly error: unknown }
type Decode<T> = ((value: unknown) => DecodeResult<T>) | undefined

type PoolPhase = "open" | "draining" | "closing" | "closed"

type SlotState = "starting" | "idle" | "busy" | "terminating"

type BaseRun = {
  readonly runId: number
  readonly onInterrupt: OnInterrupt
  readonly runtime: Snapshot
  cancelled: boolean
}

type InlineRun = BaseRun & {
  readonly kind: "inline"
  readonly taskId: number
  readonly source: string
  readonly input: unknown
  readonly transferList: ReadonlyArray<ArrayBuffer>
  readonly decodeError: Decode<unknown>
  readonly decodeOutput: Decode<unknown>
  readonly settle: (result: Result<unknown, unknown>) => void
}

type CallRun = BaseRun & {
  readonly kind: "call"
  readonly name: string
  readonly input: unknown
  readonly transferList: ReadonlyArray<ArrayBuffer>
  readonly decodeError: Decode<unknown>
  readonly decodeOutput: Decode<unknown>
  readonly settle: (result: Result<unknown, unknown>) => void
}

type StreamRun = BaseRun & {
  readonly kind: "stream"
  readonly name: string
  readonly input: unknown
  readonly transferList: ReadonlyArray<ArrayBuffer>
  readonly highWaterMark: number
  readonly decodeError: Decode<unknown>
  readonly decodeChunk: Decode<unknown>
  readonly emit: AsyncEmit<unknown, unknown>
  pendingCredits: number
  slot: WorkerSlot | undefined
}

type ActiveRun = InlineRun | CallRun | StreamRun

type WorkerSlot = {
  readonly handle: DriverHandle
  readonly cancelFlag: Int32Array<SharedArrayBuffer> | undefined
  readonly sentTasks: Set<number>
  state: SlotState
  currentRun: ActiveRun | undefined
  idleTimer: ReturnType<typeof setTimeout> | undefined
  readonly ready: PromiseWithResolvers<void>
  shutdownAck: PromiseWithResolvers<void> | undefined
}

type RoomWaiter = {
  readonly resolve: () => void
  readonly reject: (error: WorkerError) => void
}

const traceOf = (context: SpanContext | undefined): Snapshot["trace"] => {
  if (context === undefined) return undefined
  const { traceId, spanId, traceFlags } = context
  return { traceId, spanId, ...(traceFlags === undefined ? {} : { traceFlags }) }
}

export const snapshotState = (state: RuntimeState): Snapshot => ({
  fiberId: state.fiberId,
  logFields: { ...state.log.fields },
  trace: traceOf(state.trace.current?.context),
})

const parseDurationMillis = (name: string, input: DurationInput | undefined): number | undefined => {
  if (input === undefined) return undefined
  const parsed = durationFrom(input)
  if (parsed._tag === "Err") {
    throw new RangeError(`Worker pool ${name} is invalid: ${parsed.error.message}`)
  }
  return durationToMillis(parsed.value)
}

export type ResolvedPoolConfig = {
  readonly maxWorkers: number
  readonly minWorkers: number
  readonly idleTimeoutMs: number | undefined
  readonly maxQueue: number
  readonly drainMs: number
  readonly onInterrupt: OnInterrupt
}

export const resolvePoolConfig = (options: PoolOptions | undefined, defaultMax: number): ResolvedPoolConfig => {
  const maxWorkers = options?.maxWorkers ?? defaultMax
  if (!Number.isInteger(maxWorkers) || maxWorkers < 1) {
    throw new RangeError(`Worker pool expects maxWorkers to be a positive integer, got ${maxWorkers}.`)
  }
  const minWorkers = options?.minWorkers ?? 0
  if (!Number.isInteger(minWorkers) || minWorkers < 0 || minWorkers > maxWorkers) {
    throw new RangeError(
      `Worker pool expects minWorkers to be between 0 and maxWorkers (${maxWorkers}), got ${minWorkers}.`,
    )
  }
  const maxQueue =
    options?.maxQueue === undefined || options.maxQueue === "unbounded" ? Number.POSITIVE_INFINITY : options.maxQueue
  if (maxQueue !== Number.POSITIVE_INFINITY && (!Number.isInteger(maxQueue) || maxQueue < 1)) {
    throw new RangeError(`Worker pool expects maxQueue to be a positive integer or "unbounded", got ${maxQueue}.`)
  }
  const idleTimeoutMs = parseDurationMillis("idleTimeout", options?.idleTimeout)
  const drainMs = parseDurationMillis("drain", options?.drain) ?? 0
  const onInterrupt = options?.onInterrupt ?? "cooperative"

  return { maxWorkers, minWorkers, idleTimeoutMs, maxQueue, drainMs, onInterrupt }
}

const decodeOutputValue = (raw: unknown, decodeOutput: Decode<unknown>): Result<unknown, WorkerError> => {
  if (decodeOutput === undefined) return resultOk(raw)
  const decoded = decodeOutput(raw)
  return decoded._tag === "Ok"
    ? resultOk(decoded.value)
    : resultErr(
        new WorkerError({
          reason: "decode",
          message: "The worker output did not match the output schema.",
          cause: decoded.error,
        }),
      )
}

const decodeFailureValue = (raw: unknown, decodeError: Decode<unknown>): Result<never, unknown> => {
  if (decodeError === undefined) {
    return resultErr(
      new WorkerError({
        reason: "decode",
        message: "The worker failed without an error schema to decode it.",
        cause: raw,
      }),
    )
  }
  const decoded = decodeError(raw)
  return decoded._tag === "Ok"
    ? resultErr(decoded.value)
    : resultErr(
        new WorkerError({
          reason: "decode",
          message: "The worker failure did not match the error schema.",
          cause: decoded.error,
        }),
      )
}

const makeClosedError = () =>
  new WorkerError({
    reason: "closed",
    message: "The worker pool is closed.",
  })

/**
 * Create a scoped pool engine backed by a platform `Driver`.
 */
export const createPoolInternal = (
  driver: Driver,
  entry: DriverEntry,
  config: ResolvedPoolConfig,
): {
  readonly internal: PoolInternal
  readonly warmup: () => Promise<Result<void, WorkerError>>
  readonly shutdown: () => Promise<void>
} => {
  const slots = new Set<WorkerSlot>()
  const waiting: Array<ActiveRun> = []
  const roomWaiters: Array<RoomWaiter> = []
  let phase: PoolPhase = "open"
  let nextRunId = 1
  let drainDone: PromiseWithResolvers<void> | undefined

  const stats = (): PoolStats => {
    let active = 0
    let idle = 0
    for (const slot of slots) {
      if (slot.state === "busy") active += 1
      else if (slot.state === "idle") idle += 1
    }
    return { active, idle, queued: waiting.length, maxWorkers: config.maxWorkers }
  }

  const settleRun = (run: ActiveRun, result: Result<unknown, unknown>): void => {
    if (run.cancelled) return
    if (run.kind === "stream") {
      if (result._tag === "Ok") run.emit.end()
      else run.emit.fail(result.error)
      return
    }
    run.settle(result)
  }

  const admitRoom = () => {
    while (roomWaiters.length > 0 && waiting.length < config.maxQueue && phase === "open") {
      roomWaiters.shift()?.resolve()
    }
  }

  const clearIdleTimer = (slot: WorkerSlot) => {
    if (slot.idleTimer !== undefined) {
      clearTimeout(slot.idleTimer)
      slot.idleTimer = undefined
    }
  }

  const maybeResolveDrain = () => {
    if (drainDone === undefined) return
    for (const slot of slots) {
      if (slot.state === "busy") return
    }
    drainDone.resolve()
  }

  const terminateSlot = (slot: WorkerSlot): Promise<void> => {
    if (slot.state === "terminating") return Promise.resolve()
    slot.state = "terminating"
    clearIdleTimer(slot)
    slots.delete(slot)
    maybeResolveDrain()
    return slot.handle.terminate().catch(() => undefined)
  }

  const scheduleIdleEviction = (slot: WorkerSlot) => {
    clearIdleTimer(slot)
    if (config.idleTimeoutMs === undefined || phase !== "open") return
    if (slots.size <= config.minWorkers) return
    slot.idleTimer = setTimeout(() => {
      slot.idleTimer = undefined
      if (slot.state === "idle" && slots.size > config.minWorkers) {
        void terminateSlot(slot)
      }
    }, config.idleTimeoutMs)
    if (typeof slot.idleTimer === "object" && "unref" in slot.idleTimer && typeof slot.idleTimer.unref === "function") {
      slot.idleTimer.unref()
    }
  }

  const markIdle = (slot: WorkerSlot) => {
    if (slot.state === "terminating") return
    slot.currentRun = undefined
    slot.state = "idle"
    slot.handle.unref?.()
    if (phase === "draining") {
      maybeResolveDrain()
      return
    }
    if (phase !== "open") {
      void terminateSlot(slot)
      return
    }
    scheduleIdleEviction(slot)
    pump()
  }

  const dispatchToSlot = (slot: WorkerSlot, run: ActiveRun) => {
    clearIdleTimer(slot)
    slot.state = "busy"
    slot.currentRun = run
    slot.handle.ref?.()
    if (slot.cancelFlag !== undefined) {
      Atomics.store(slot.cancelFlag, 0, 0)
    }

    let message: MainToWorker
    switch (run.kind) {
      case "inline": {
        const needsSource = !slot.sentTasks.has(run.taskId)
        message = {
          type: "run",
          runId: run.runId,
          taskId: run.taskId,
          ...(needsSource ? { source: run.source } : {}),
          input: run.input,
          runtime: run.runtime,
        }
        break
      }
      case "call":
        message = {
          type: "call",
          runId: run.runId,
          name: run.name,
          input: run.input,
          runtime: run.runtime,
        }
        break
      case "stream":
        run.slot = slot
        message = {
          type: "stream",
          runId: run.runId,
          name: run.name,
          input: run.input,
          runtime: run.runtime,
          credits: run.pendingCredits,
        }
        run.pendingCredits = 0
        break
    }

    try {
      slot.handle.postMessage(message, run.transferList.length > 0 ? run.transferList : undefined)
    } catch (cause) {
      if (run.kind === "stream") run.slot = undefined
      markIdle(slot)
      settleRun(
        run,
        resultErr(
          new WorkerError({
            reason: "clone",
            message: messageOf(cause, "The worker input could not be cloned or transferred."),
            cause,
          }),
        ),
      )
      return
    }

    if (run.kind === "inline") {
      slot.sentTasks.add(run.taskId)
    }
  }

  const handleWorkerMessage = (slot: WorkerSlot, raw: unknown) => {
    if (!isWorkerToMain(raw)) return

    if (raw.type === "ready") {
      slot.ready.resolve()
      if (slot.state === "starting") {
        markIdle(slot)
      }
      return
    }

    if (raw.type === "init_error") {
      const error = new WorkerError({
        reason: "start",
        message: messageOf(raw.cause, "The worker failed to initialize."),
        cause: raw.cause,
      })
      slot.ready.reject(error)
      void terminateSlot(slot)
      if (slots.size === 0) {
        for (const pending of waiting.splice(0)) settleRun(pending, resultErr(error))
        admitRoom()
      }
      return
    }

    if (raw.type === "shutdown_done") {
      slot.shutdownAck?.resolve()
      return
    }

    const run = slot.currentRun
    if (run === undefined || run.runId !== raw.runId) return

    switch (raw.type) {
      case "done": {
        if (run.kind === "stream") {
          markIdle(slot)
          if (!run.cancelled) run.emit.end()
          return
        }
        const decoded = decodeOutputValue(raw.value, run.decodeOutput)
        markIdle(slot)
        settleRun(run, decoded)
        return
      }
      case "fail": {
        const decoded = decodeFailureValue(raw.error, run.decodeError)
        if (run.kind === "stream") run.slot = undefined
        markIdle(slot)
        settleRun(run, decoded)
        return
      }
      case "throw": {
        const error = new WorkerError({
          reason: "thrown",
          message: messageOf(raw.cause, "The worker threw an unhandled error."),
          cause: raw.cause,
        })
        if (run.kind === "stream") run.slot = undefined
        markIdle(slot)
        settleRun(run, resultErr(error))
        return
      }
      case "clone_error": {
        const error = new WorkerError({
          reason: "clone",
          message: raw.message,
          cause: raw.cause,
        })
        if (run.kind === "stream") run.slot = undefined
        markIdle(slot)
        settleRun(run, resultErr(error))
        return
      }
      case "cancelled": {
        if (run.kind === "stream") run.slot = undefined
        markIdle(slot)
        return
      }
      case "chunk": {
        if (run.kind !== "stream" || run.cancelled) return
        if (run.decodeChunk === undefined) {
          run.emit.chunk(raw.items)
          return
        }
        const decodedItems: Array<unknown> = []
        for (const item of raw.items) {
          const decoded = run.decodeChunk(item)
          if (decoded._tag === "Err") {
            const error = new WorkerError({
              reason: "decode",
              message: "The worker stream chunk did not match the chunk schema.",
              cause: decoded.error,
            })
            run.cancelled = true
            run.slot = undefined
            if (slot.cancelFlag !== undefined) Atomics.store(slot.cancelFlag, 0, 1)
            try {
              slot.handle.postMessage({ type: "cancel", runId: run.runId } satisfies MainToWorker)
            } catch {
              // Worker is already gone.
            }
            run.emit.fail(error)
            return
          }
          decodedItems.push(decoded.value)
        }
        run.emit.chunk(decodedItems)
        return
      }
      case "stream_end": {
        if (run.kind === "stream") {
          run.slot = undefined
          markIdle(slot)
          if (!run.cancelled) run.emit.end()
        }
        return
      }
    }
  }

  const handleWorkerFailure = (slot: WorkerSlot, cause: unknown) => {
    if (slot.state === "terminating") return
    const wasStarting = slot.state === "starting"
    const run = slot.currentRun
    slot.currentRun = undefined
    slot.state = "terminating"
    clearIdleTimer(slot)
    slots.delete(slot)

    const error = new WorkerError({
      reason: wasStarting ? "start" : "crashed",
      message: messageOf(cause, wasStarting ? "The worker failed to start." : "The worker exited unexpectedly."),
      cause,
    })

    if (wasStarting) {
      slot.ready.reject(error)
    }
    if (run !== undefined) {
      if (run.kind === "stream") run.slot = undefined
      settleRun(run, resultErr(error))
    }
    slot.shutdownAck?.resolve()
    maybeResolveDrain()

    if (phase !== "open") return
    if (wasStarting && slots.size === 0) {
      for (const pending of waiting.splice(0)) settleRun(pending, resultErr(error))
      admitRoom()
      return
    }
    pump()
  }

  const spawnSlot = (): WorkerSlot | WorkerError => {
    const cancelFlag =
      typeof SharedArrayBuffer === "function"
        ? new Int32Array(new SharedArrayBuffer(Int32Array.BYTES_PER_ELEMENT))
        : undefined
    let handle: DriverHandle
    try {
      handle = driver.spawn(entry, cancelFlag)
    } catch (cause) {
      return new WorkerError({
        reason: "start",
        message: messageOf(cause, "Could not spawn worker thread."),
        cause,
      })
    }

    const slot: WorkerSlot = {
      handle,
      cancelFlag,
      sentTasks: new Set(),
      state: "starting",
      currentRun: undefined,
      idleTimer: undefined,
      ready: Promise.withResolvers<void>(),
      shutdownAck: undefined,
    }
    // Suppress unhandled rejection when callers did not await warmup directly.
    void slot.ready.promise.catch(() => undefined)
    slots.add(slot)

    handle.onMessage((message) => handleWorkerMessage(slot, message))
    handle.onError((cause) => handleWorkerFailure(slot, cause))
    handle.onExit((code) => {
      handleWorkerFailure(
        slot,
        code === 0 ? new Error("Worker exited unexpectedly.") : new Error(`Worker exited with code ${code}.`),
      )
    })

    return slot
  }

  const pump = () => {
    if (phase !== "open") return
    while (waiting.length > 0) {
      let idleSlot: WorkerSlot | undefined
      for (const slot of slots) {
        if (slot.state === "idle") {
          idleSlot = slot
          break
        }
      }
      if (idleSlot !== undefined) {
        const run = waiting.shift()!
        admitRoom()
        if (!run.cancelled) {
          dispatchToSlot(idleSlot, run)
        }
        continue
      }
      if (slots.size < config.maxWorkers) {
        const spawned = spawnSlot()
        if (spawned instanceof WorkerError) {
          const run = waiting.shift()!
          admitRoom()
          settleRun(run, resultErr(spawned))
          continue
        }
      }
      break
    }
  }

  const cancelRun = (run: ActiveRun) => {
    if (run.cancelled) return
    run.cancelled = true

    const queueIndex = waiting.indexOf(run)
    if (queueIndex !== -1) {
      waiting.splice(queueIndex, 1)
      admitRoom()
      return
    }

    for (const slot of slots) {
      if (slot.currentRun !== run) continue
      if (run.onInterrupt === "terminate") {
        slot.currentRun = undefined
        if (run.kind === "stream") run.slot = undefined
        void terminateSlot(slot).then(() => {
          pump()
          return undefined
        })
        return
      }
      if (slot.cancelFlag !== undefined) {
        Atomics.store(slot.cancelFlag, 0, 1)
      }
      try {
        slot.handle.postMessage({ type: "cancel", runId: run.runId } satisfies MainToWorker)
      } catch {
        // Worker is already gone.
      }
      return
    }
  }

  const awaitQueueRoom = (): Fx<void, WorkerError> =>
    makeFx<void, WorkerError>(function* () {
      if (phase !== "open") return yield* makeClosedError()
      if (waiting.length < config.maxQueue) return
      let waiter: RoomWaiter | undefined
      return yield* interruptibleAsync<void, WorkerError>(
        () =>
          new Promise((resolve) => {
            waiter = {
              resolve: () => resolve(resultOk(undefined)),
              reject: (error) => resolve(resultErr(error)),
            }
            roomWaiters.push(waiter)
          }),
        () => {
          if (waiter !== undefined) {
            const index = roomWaiters.indexOf(waiter)
            if (index !== -1) roomWaiters.splice(index, 1)
          }
        },
      )
    })

  const executeRequest = <A, E>(
    build: (runId: number, runtime: Snapshot, settle: (r: Result<unknown, unknown>) => void) => InlineRun | CallRun,
  ): Fx<A, E | WorkerError> =>
    makeFx<A, E | WorkerError>(function* () {
      yield* awaitQueueRoom()
      if (phase !== "open") return yield* makeClosedError()

      let run: ActiveRun | undefined
      return yield* interruptibleAsync<A, E | WorkerError>(
        (state) =>
          new Promise((resolve) => {
            if (phase !== "open") {
              resolve(resultErr(makeClosedError()))
              return
            }
            const runId = nextRunId
            nextRunId += 1
            run = build(runId, snapshotState(state), (result) => resolve(result as Result<A, E | WorkerError>))
            waiting.push(run)
            pump()
          }),
        () => {
          if (run !== undefined) cancelRun(run)
        },
      )
    })

  const internal: PoolInternal = {
    maxWorkers: config.maxWorkers,
    stats,
    runInline: (request) =>
      executeRequest((runId, runtime, settle) => ({
        kind: "inline",
        runId,
        taskId: request.taskId,
        source: request.source,
        input: request.input,
        transferList: request.transferList,
        runtime,
        onInterrupt: request.onInterrupt ?? config.onInterrupt,
        decodeError: request.decodeError,
        decodeOutput: request.decodeOutput,
        cancelled: false,
        settle,
      })),
    callModule: (request) =>
      executeRequest((runId, runtime, settle) => ({
        kind: "call",
        runId,
        name: request.name,
        input: request.input,
        transferList: request.transferList,
        runtime,
        onInterrupt: request.onInterrupt ?? config.onInterrupt,
        decodeError: request.decodeError,
        decodeOutput: request.decodeOutput,
        cancelled: false,
        settle,
      })),
    streamModule: <A, E>(request: Parameters<PoolInternal["streamModule"]>[0]): StreamType<A, E | WorkerError> =>
      Stream.async<A, E | WorkerError>(
        (emit) =>
          makeFx<() => void, E | WorkerError>(function* () {
            yield* awaitQueueRoom()
            if (phase !== "open") return yield* makeClosedError()
            const state = yield* getRuntimeState()
            const runId = nextRunId
            nextRunId += 1
            const run: StreamRun = {
              kind: "stream",
              runId,
              name: request.name,
              input: request.input,
              transferList: request.transferList,
              highWaterMark: request.highWaterMark,
              runtime: snapshotState(state),
              onInterrupt: request.onInterrupt ?? config.onInterrupt,
              decodeError: request.decodeError,
              decodeChunk: request.decodeChunk,
              emit: emit as AsyncEmit<unknown, unknown>,
              pendingCredits: 0,
              slot: undefined,
              cancelled: false,
            }

            emit.onDemand((credits) => {
              if (run.cancelled) return
              if (run.slot === undefined) {
                run.pendingCredits += credits
                return
              }
              try {
                run.slot.handle.postMessage({ type: "pull", runId: run.runId, credits } satisfies MainToWorker)
              } catch {
                // Worker is already gone.
              }
            })

            waiting.push(run)
            pump()

            return () => {
              cancelRun(run)
            }
          }),
        { bufferSize: request.highWaterMark },
      ),
  }

  const warmup = async (): Promise<Result<void, WorkerError>> => {
    if (config.minWorkers === 0) return resultOk(undefined)
    const spawned: Array<WorkerSlot> = []
    for (let i = 0; i < config.minWorkers; i += 1) {
      const slot = spawnSlot()
      if (slot instanceof WorkerError) {
        await shutdown()
        return resultErr(slot)
      }
      spawned.push(slot)
    }
    try {
      await Promise.all(spawned.map((slot) => slot.ready.promise))
      return resultOk(undefined)
    } catch (cause) {
      await shutdown()
      return resultErr(
        cause instanceof WorkerError
          ? cause
          : new WorkerError({
              reason: "start",
              message: messageOf(cause, "The worker failed to start."),
              cause,
            }),
      )
    }
  }

  const shutdown = async (): Promise<void> => {
    if (phase === "closing" || phase === "closed") return
    phase = "draining"
    const closedError = makeClosedError()
    for (const waiter of roomWaiters.splice(0)) waiter.reject(closedError)
    for (const pending of waiting.splice(0)) settleRun(pending, resultErr(closedError))

    let hasBusy = false
    for (const slot of slots) {
      clearIdleTimer(slot)
      if (slot.state === "busy") hasBusy = true
    }

    if (hasBusy && config.drainMs > 0) {
      drainDone = Promise.withResolvers<void>()
      let timer: ReturnType<typeof setTimeout> | undefined
      await Promise.race([
        drainDone.promise,
        new Promise<void>((resolve) => {
          timer = setTimeout(resolve, config.drainMs)
        }),
      ])
      clearTimeout(timer)
      drainDone = undefined
    }

    phase = "closing"
    const activeSlots = [...slots]
    for (const slot of activeSlots) {
      if (slot.currentRun !== undefined) {
        const run = slot.currentRun
        slot.currentRun = undefined
        if (slot.cancelFlag !== undefined) Atomics.store(slot.cancelFlag, 0, 1)
        try {
          slot.handle.postMessage({ type: "cancel", runId: run.runId } satisfies MainToWorker)
        } catch {
          // Ignore post failures during shutdown.
        }
        settleRun(run, resultErr(closedError))
      }
    }

    // Give module workers a short chance to run Layer finalizers cleanly before terminate.
    if (entry._tag === "Module") {
      const graceful: Array<Promise<void>> = []
      for (const slot of activeSlots) {
        if (slot.state === "idle") {
          const ack = Promise.withResolvers<void>()
          slot.shutdownAck = ack
          try {
            slot.handle.postMessage({ type: "shutdown" } satisfies MainToWorker)
            graceful.push(ack.promise)
          } catch {
            ack.resolve()
          }
        }
      }
      if (graceful.length > 0) {
        let timer: ReturnType<typeof setTimeout> | undefined
        await Promise.race([
          Promise.allSettled(graceful),
          new Promise<void>((resolve) => {
            timer = setTimeout(resolve, Math.max(250, Math.min(config.drainMs || 1000, 5000)))
          }),
        ])
        clearTimeout(timer)
      }
    }

    await Promise.allSettled(activeSlots.map((slot) => terminateSlot(slot)))
    phase = "closed"
  }

  return { internal, warmup, shutdown }
}

/**
 * Service tag for the scoped inline worker pool (`Worker.fn` / `Worker.map`).
 * Provide it with `NodeWorker.pool`, `Worker.webPool`, or `Worker.inlinePool`.
 */
export const PoolTag = Service.tag<Pool>()("@understudy-build/fx/Worker/Pool")

/** Service key type for `Worker.Pool`. */
export type PoolKey = Service.Key<typeof PoolTag>

/** Build a `Layer` providing `Pool` for inline tasks (`Worker.fn` / `Worker.map`). */
export const buildPoolLayer = <Key extends string>(
  tag: Service.Tag<Pool, Key>,
  driver: Driver,
  options?: PoolOptions,
): LayerType<Key, WorkerError> => {
  const config = resolvePoolConfig(options, driver.defaultMaxWorkers())
  return Layer.fx(
    tag,
    makeFx<Pool, WorkerError, Scope.Key>(function* () {
      const { internal, warmup, shutdown } = createPoolInternal(driver, { _tag: "Inline" }, config)
      const scope = yield* ScopeTag
      yield* scope.addFinalizer(() => fxPromise(() => shutdown()))
      yield* interruptibleAsync<void, WorkerError>(
        () => warmup(),
        () => {
          void shutdown()
        },
      )
      return {
        maxWorkers: internal.maxWorkers,
        stats: fxSync(() => internal.stats()),
        [poolKey]: internal,
      }
    }),
  )
}

/* oxlint-enable no-unsafe-type-assertion */
