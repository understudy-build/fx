import { makeFx } from "../fx/fx.make.ts"
import { interruptibleAsync, runLifecycle } from "../fx/fx.runtime.ts"
import type { Fx } from "../fx/fx.types.ts"
import * as Layer from "../layer/layer.ts"
import * as Log from "../log/log.ts"
import { service as provideService } from "../provide/provide.ts"
import { ok as resultOk } from "../result/result.ts"
import type { Result } from "../result/result.types.ts"
import * as Runtime from "../runtime/runtime.ts"
import { decode as decodeWith, encode as encodeWith } from "../schema/schema.ts"
import type { Any } from "../schema/schema.types.ts"
import { Tag as ScopeTag, make as makeScope } from "../scope/scope.ts"
import { streamKey } from "../stream/stream.types.ts"
import type { Stream } from "../stream/stream.types.ts"
import * as Trace from "../trace/trace.ts"
import { WorkerError } from "./worker.errors.ts"
import { messageOf, serializeCause } from "./worker.protocol.ts"
import type { MainToWorker, WorkerToMain } from "./worker.protocol.ts"
import { unwrapTransfer } from "./worker.transfer.ts"
import { contractKey } from "./worker.types.ts"
import type {
  AnyProcedureSpec,
  Codec,
  PoolInternal,
  Procedures,
  ServeOptions,
  Snapshot,
  WorkerService,
  WorkerTag,
} from "./worker.types.ts"

/* oxlint-disable no-unsafe-type-assertion, no-await-in-loop -- Worker RPC encodes/decodes at the message boundary and pulls stream chunks sequentially as credits arrive. */

const isCloneCodec = (codec: Codec | undefined): boolean =>
  codec !== undefined && typeof codec === "object" && "_tag" in codec && codec._tag === "Clone"

export const asSchema = (codec: Codec | undefined): Any | undefined =>
  codec === undefined || isCloneCodec(codec) ? undefined : (codec as Any)

/** Build the caller-side typed service for a `Worker.define` contract backed by a `PoolInternal`. */
export function buildModuleService<Key extends string, P extends Procedures>(
  contract: WorkerTag<Key, P>,
  pool: PoolInternal,
): WorkerService<P> {
  const { procedures } = contract[contractKey]
  const service: Record<string, unknown> = {}

  for (const [name, spec] of Object.entries(procedures)) {
    const inputSchema = asSchema(spec.input)
    const errorSchema = spec.error
    const decodeError = errorSchema === undefined ? undefined : decodeWith(errorSchema)

    if (spec._tag === "Call") {
      const outputSchema = asSchema(spec.output)
      const decodeOutput = outputSchema === undefined ? undefined : decodeWith(outputSchema)

      service[name] = (rawInput: unknown) =>
        makeFx<unknown, unknown>(function* () {
          const { value, transferList } = unwrapTransfer(rawInput)
          let wireInput = value
          if (inputSchema !== undefined) {
            const encoded = encodeWith(inputSchema, value)
            if (encoded._tag === "Err") {
              return yield* new WorkerError({
                reason: "decode",
                message: `Worker call "${name}" input failed to encode.`,
                cause: encoded.error,
              })
            }
            wireInput = encoded.value
          }
          return yield* pool.callModule({
            name,
            input: wireInput,
            transferList,
            onInterrupt: spec.onInterrupt,
            decodeError,
            decodeOutput,
          })
        })
    } else {
      const chunkSchema = asSchema(spec.chunk)
      const decodeChunk = chunkSchema === undefined ? undefined : decodeWith(chunkSchema)
      const highWaterMark = spec.highWaterMark ?? 16

      service[name] = (rawInput: unknown): Stream<unknown, unknown> => {
        const { value, transferList } = unwrapTransfer(rawInput)
        let wireInput = value
        if (inputSchema !== undefined) {
          const encoded = encodeWith(inputSchema, value)
          if (encoded._tag === "Err") {
            const error = new WorkerError({
              reason: "decode",
              message: `Worker stream "${name}" input failed to encode.`,
              cause: encoded.error,
            })
            return {
              _tag: "Stream",
              [streamKey]: () =>
                makeFx(function* () {
                  return yield* error
                }),
            }
          }
          wireInput = encoded.value
        }
        return pool.streamModule({
          name,
          input: wireInput,
          transferList,
          onInterrupt: spec.onInterrupt,
          highWaterMark,
          decodeError,
          decodeChunk,
        })
      }
    }
  }

  return service as WorkerService<P>
}

export type WorkerPort = {
  postMessage(message: WorkerToMain, transferList?: ReadonlyArray<ArrayBuffer>): void
  onMessage(listener: (message: unknown) => void): void
  close?(): void
}

const isMainToWorker = (value: unknown): value is MainToWorker =>
  typeof value === "object" && value !== null && "type" in value && typeof value.type === "string"

const withCallerContext = <A, E, R>(name: string, runtime: Snapshot, fx: Fx<A, E, R>): Fx<A, E, R> => {
  const logged = Object.keys(runtime.logFields).length > 0 ? Log.withFields(runtime.logFields)(fx) : fx
  return runtime.trace !== undefined ? Trace.span(name, { parent: runtime.trace, kind: "consumer" })(logged) : logged
}

const encodeWire = (schema: Any | undefined, value: unknown): Result<unknown, unknown> =>
  schema === undefined ? resultOk(value) : encodeWith(schema, value)

const decodeWire = (schema: Any | undefined, value: unknown): Result<unknown, unknown> =>
  schema === undefined ? resultOk(value) : decodeWith(schema, value)

type ActiveStreamState = {
  credits: number
  wake: (() => void) | undefined
}

/**
 * Bind a `Worker.define` contract's `Fx` and `Stream` handlers to a worker port
 * (`node:worker_threads` `parentPort` or Web Worker `self`).
 */
export function serveOnPort<Key extends string, P extends Procedures, R, E>(
  port: WorkerPort,
  contract: WorkerTag<Key, P>,
  options: ServeOptions<P, R, E>,
): void {
  const { procedures } = contract[contractKey]
  const handlers = options.handlers as Record<string, (input: unknown) => unknown>
  const layer = (options.layer ?? Layer.merge()) as Layer.Layer<R, E>

  const activeFibers = new Map<number, { readonly interrupt: () => Promise<unknown> }>()
  const activeStreams = new Map<number, ActiveStreamState>()
  let runtime: Runtime.Runtime<R> | undefined
  let ready = false
  const buffered: Array<MainToWorker> = []

  const safePost = (message: WorkerToMain, transferList?: ReadonlyArray<ArrayBuffer>) => {
    try {
      if (transferList !== undefined && transferList.length > 0) {
        port.postMessage(message, transferList)
      } else {
        port.postMessage(message)
      }
    } catch (cause) {
      if ("runId" in message) {
        try {
          port.postMessage({
            type: "clone_error",
            runId: message.runId,
            message: messageOf(cause, "The worker reply could not be cloned or transferred."),
            cause: serializeCause(cause),
          })
        } catch {
          // Port is closed.
        }
      }
    }
  }

  const handleCall = (msg: Extract<MainToWorker, { readonly type: "call" }>) => {
    const spec = procedures[msg.name] as AnyProcedureSpec | undefined
    const handler = handlers[msg.name]
    if (spec === undefined || spec._tag !== "Call" || handler === undefined || runtime === undefined) {
      safePost({
        type: "throw",
        runId: msg.runId,
        cause: { name: "Error", message: `Unknown worker call procedure "${msg.name}".` },
      })
      return
    }

    const decodedInput = decodeWire(asSchema(spec.input), msg.input)
    if (decodedInput._tag === "Err") {
      safePost({
        type: "throw",
        runId: msg.runId,
        cause: { name: "Error", message: `Worker call "${msg.name}" input did not match schema.` },
      })
      return
    }

    const fx = withCallerContext(msg.name, msg.runtime, handler(decodedInput.value) as Fx<unknown, unknown, R>)
    const fiber = runtime.runFork(fx)
    activeFibers.set(msg.runId, fiber)

    void fiber.await().then((exit) => {
      activeFibers.delete(msg.runId)
      switch (exit._tag) {
        case "Ok": {
          const { value, transferList } = unwrapTransfer(exit.value)
          const encoded = encodeWire(asSchema(spec.output), value)
          if (encoded._tag === "Err") {
            safePost({
              type: "throw",
              runId: msg.runId,
              cause: serializeCause(encoded.error),
            })
            return undefined
          }
          safePost({ type: "done", runId: msg.runId, value: encoded.value }, transferList)
          return undefined
        }
        case "Err": {
          const encoded = encodeWire(spec.error, exit.error)
          if (encoded._tag === "Err") {
            safePost({
              type: "throw",
              runId: msg.runId,
              cause: serializeCause(encoded.error),
            })
            return undefined
          }
          safePost({ type: "fail", runId: msg.runId, error: encoded.value })
          return undefined
        }
        case "Defect":
          safePost({ type: "throw", runId: msg.runId, cause: serializeCause(exit.defect) })
          return undefined
        case "Interrupted":
          safePost({ type: "cancelled", runId: msg.runId })
          return undefined
      }
    })
  }

  const handleStream = (msg: Extract<MainToWorker, { readonly type: "stream" }>) => {
    const spec = procedures[msg.name] as AnyProcedureSpec | undefined
    const handler = handlers[msg.name]
    if (spec === undefined || spec._tag !== "Stream" || handler === undefined || runtime === undefined) {
      safePost({
        type: "throw",
        runId: msg.runId,
        cause: { name: "Error", message: `Unknown worker stream procedure "${msg.name}".` },
      })
      return
    }

    const decodedInput = decodeWire(asSchema(spec.input), msg.input)
    if (decodedInput._tag === "Err") {
      safePost({
        type: "throw",
        runId: msg.runId,
        cause: { name: "Error", message: `Worker stream "${msg.name}" input did not match schema.` },
      })
      return
    }

    const streamState: ActiveStreamState = { credits: msg.credits, wake: undefined }
    activeStreams.set(msg.runId, streamState)
    const chunkSchema = asSchema(spec.chunk)
    const source = handler(decodedInput.value) as Stream<unknown, unknown, R>

    const waitForCredits = makeFx<void>(function* () {
      while (streamState.credits <= 0) {
        yield* interruptibleAsync<void, never>(
          () =>
            new Promise((resolve) => {
              streamState.wake = () => resolve(resultOk(undefined))
              if (streamState.credits > 0) {
                streamState.wake = undefined
                resolve(resultOk(undefined))
              }
            }),
          () => {
            streamState.wake = undefined
          },
        )
      }
    })

    const runner = withCallerContext(
      msg.name,
      msg.runtime,
      makeFx<void, unknown, R>(function* () {
        const scope = makeScope()
        const body = makeFx<void, unknown, R>(function* () {
          const pull = yield* provideService(ScopeTag, scope)(source[streamKey]())
          while (true) {
            yield* waitForCredits
            const next = yield* pull
            if (next._tag === "None") return
            const items: Array<unknown> = []
            const transferList: Array<ArrayBuffer> = []
            for (const rawItem of next.value) {
              const unwrapped = unwrapTransfer(rawItem)
              const encoded = encodeWire(chunkSchema, unwrapped.value)
              if (encoded._tag === "Err") {
                throw encoded.error
              }
              items.push(encoded.value)
              for (const buffer of unwrapped.transferList) transferList.push(buffer)
            }
            streamState.credits -= items.length
            safePost({ type: "chunk", runId: msg.runId, items }, transferList)
          }
        })
        return yield* runLifecycle(body, {
          run: (exit) => scope.close(exit),
        })
      }),
    )

    const fiber = runtime.runFork(runner)
    activeFibers.set(msg.runId, fiber)

    void fiber.await().then((exit) => {
      activeFibers.delete(msg.runId)
      activeStreams.delete(msg.runId)
      switch (exit._tag) {
        case "Ok":
          safePost({ type: "stream_end", runId: msg.runId })
          return undefined
        case "Err": {
          const encoded = encodeWire(spec.error, exit.error)
          if (encoded._tag === "Err") {
            safePost({ type: "throw", runId: msg.runId, cause: serializeCause(encoded.error) })
            return undefined
          }
          safePost({ type: "fail", runId: msg.runId, error: encoded.value })
          return undefined
        }
        case "Defect":
          safePost({ type: "throw", runId: msg.runId, cause: serializeCause(exit.defect) })
          return undefined
        case "Interrupted":
          safePost({ type: "cancelled", runId: msg.runId })
          return undefined
      }
    })
  }

  const handleMessage = (msg: MainToWorker) => {
    switch (msg.type) {
      case "init":
        return
      case "call":
        handleCall(msg)
        return
      case "stream":
        handleStream(msg)
        return
      case "pull": {
        const streamState = activeStreams.get(msg.runId)
        if (streamState !== undefined) {
          streamState.credits += msg.credits
          const wake = streamState.wake
          streamState.wake = undefined
          wake?.()
        }
        return
      }
      case "cancel": {
        const fiber = activeFibers.get(msg.runId)
        if (fiber !== undefined) void fiber.interrupt()
        return
      }
      case "shutdown": {
        void (async () => {
          await Promise.allSettled([...activeFibers.values()].map((fiber) => fiber.interrupt()))
          if (runtime !== undefined) await runtime.close()
          safePost({ type: "shutdown_done" })
          port.close?.()
        })()
        return
      }
      case "run":
        return
    }
  }

  port.onMessage((raw) => {
    if (!isMainToWorker(raw)) return
    if (!ready) {
      if (raw.type !== "init") buffered.push(raw)
      return
    }
    handleMessage(raw)
  })

  void Runtime.open(layer).then((opened) => {
    if (opened._tag !== "Ok") {
      const cause =
        opened._tag === "Err"
          ? opened.error
          : opened._tag === "Defect"
            ? opened.defect
            : new Error("Worker startup was interrupted.")
      safePost({ type: "init_error", cause: serializeCause(cause) })
      return undefined
    }
    runtime = opened.value
    ready = true
    safePost({ type: "ready" })
    for (const msg of buffered.splice(0)) handleMessage(msg)
    return undefined
  })
}

/* oxlint-enable no-unsafe-type-assertion, no-await-in-loop */
