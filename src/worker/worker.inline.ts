import { makeFx, sync as fxSync } from "../fx/fx.make.ts"
import { getRuntimeState, interruptibleAsync, runLifecycle } from "../fx/fx.runtime.ts"
import type { Fx } from "../fx/fx.types.ts"
import * as Layer from "../layer/layer.ts"
import type { Layer as LayerType } from "../layer/layer.types.ts"
import * as Log from "../log/log.ts"
import { service as provideService } from "../provide/provide.ts"
import { err as resultErr, ok as resultOk } from "../result/result.ts"
import type { Result } from "../result/result.types.ts"
import * as Runtime from "../runtime/runtime.ts"
import { decode as decodeWith, encode as encodeWith } from "../schema/schema.ts"
import { Tag as ScopeTag, make as makeScope } from "../scope/scope.ts"
import type * as Scope from "../scope/scope.ts"
import type * as Service from "../service/service.ts"
import * as Stream from "../stream/stream.ts"
import { streamKey } from "../stream/stream.types.ts"
import type { Stream as StreamType } from "../stream/stream.types.ts"
import * as Trace from "../trace/trace.ts"
import { WorkerError } from "./worker.errors.ts"
import { snapshotState } from "./worker.pool.ts"
import { messageOf, serializeCause } from "./worker.protocol.ts"
import { asSchema } from "./worker.serve.ts"
import { Transferred, cloneWithTransfer, unwrapTransfer } from "./worker.transfer.ts"
import { contractKey, poolKey } from "./worker.types.ts"
import type {
  AnyProcedureSpec,
  Ctx,
  InlinePoolOptions,
  Pool,
  PoolInternal,
  Procedures,
  ServeOptions,
  Snapshot,
  Transferable,
  WorkerService,
  WorkerTag,
} from "./worker.types.ts"

/* oxlint-disable no-unsafe-type-assertion -- In-process test layers mirror the worker boundary with structuredClone and schema codecs. */

class InlineFailure {
  readonly error: unknown

  constructor(error: unknown) {
    this.error = error
  }
}

/**
 * In-process `Pool` layer for fast unit and seam tests without spawning threads.
 *
 * By default (`clone: true`, `isolate: true`), inputs and outputs still pass
 * through `structuredClone` (detaching transferred buffers) and inline bodies
 * rebuild through `new Function` to catch outer closures.
 */
export const buildInlinePoolLayer = <Key extends string>(
  tag: Service.Tag<Pool, Key>,
  options?: InlinePoolOptions,
): LayerType<Key> => {
  const maxWorkers = options?.maxWorkers ?? 4
  if (!Number.isInteger(maxWorkers) || maxWorkers < 1) {
    throw new RangeError(`Worker.inlinePool expects maxWorkers to be a positive integer, got ${maxWorkers}.`)
  }
  const shouldClone = options?.clone ?? true
  const shouldIsolate = options?.isolate ?? true

  return Layer.fx(
    tag,
    makeFx<Pool, never, Scope.Key>(function* () {
      const compiled = new Map<number, (input: unknown, ctx: Ctx<unknown>) => unknown>()
      let active = 0
      const waiting: Array<() => void> = []
      let closed = false

      const scope = yield* ScopeTag
      yield* scope.addFinalizer(() =>
        fxSync(() => {
          closed = true
          for (const wake of waiting.splice(0)) wake()
        }),
      )

      const acquireSlot = (): Fx<void, WorkerError> =>
        makeFx<void, WorkerError>(function* () {
          if (closed) return yield* new WorkerError({ reason: "closed", message: "The worker pool is closed." })
          if (active < maxWorkers) {
            active += 1
            return
          }
          let entry: (() => void) | undefined
          yield* interruptibleAsync<void, WorkerError>(
            () =>
              new Promise((resolve) => {
                entry = () => {
                  if (closed) {
                    resolve(resultErr(new WorkerError({ reason: "closed", message: "The worker pool is closed." })))
                  } else {
                    active += 1
                    resolve(resultOk(undefined))
                  }
                }
                waiting.push(entry)
              }),
            () => {
              if (entry !== undefined) {
                const index = waiting.indexOf(entry)
                if (index !== -1) waiting.splice(index, 1)
              }
            },
          )
        })

      const releaseSlot = () => {
        active = Math.max(0, active - 1)
        const next = waiting.shift()
        next?.()
      }

      const internal: PoolInternal = {
        maxWorkers,
        stats: () => ({
          active,
          idle: Math.max(0, maxWorkers - active),
          queued: waiting.length,
          maxWorkers,
        }),
        runInline: <A, E>(request: Parameters<PoolInternal["runInline"]>[0]): Fx<A, E | WorkerError> =>
          makeFx<A, E | WorkerError>(function* () {
            yield* acquireSlot()
            const controller = new AbortController()
            return yield* interruptibleAsync<A, E | WorkerError>(
              async (state): Promise<Result<A, E | WorkerError>> => {
                try {
                  let fn: ((input: unknown, ctx: Ctx<unknown>) => unknown) | undefined
                  if (!shouldIsolate && request.direct !== undefined) {
                    fn = request.direct
                  } else {
                    fn = compiled.get(request.taskId)
                    if (fn === undefined) {
                      // oxlint-disable-next-line typescript-eslint/no-implied-eval -- Mirrors worker source isolation in tests.
                      fn = new Function(`return (${request.source});`)() as (
                        input: unknown,
                        ctx: Ctx<unknown>,
                      ) => unknown
                      compiled.set(request.taskId, fn)
                    }
                  }

                  const input = shouldClone ? cloneWithTransfer(request.input, request.transferList) : request.input

                  const ctx: Ctx<unknown> = {
                    runtime: snapshotState(state),
                    signal: controller.signal,
                    cancelled: () => controller.signal.aborted,
                    fail: (error) => new InlineFailure(error) as never,
                    transfer: ((value: unknown, buffers?: ReadonlyArray<Transferable>) =>
                      new Transferred(value, buffers ?? [value as Transferable])) as Ctx<unknown>["transfer"],
                  }

                  // Yield a microtask so synchronous loops and cancellation behave asynchronously like threads.
                  await Promise.resolve()
                  if (controller.signal.aborted) {
                    return resultErr(new WorkerError({ reason: "closed", message: "The run was interrupted." }))
                  }

                  const raw = await fn(input, ctx)
                  if (raw instanceof InlineFailure) {
                    const wireError = shouldClone ? cloneWithTransfer(raw.error, []) : raw.error
                    if (request.decodeError === undefined) {
                      return resultErr(
                        new WorkerError({
                          reason: "decode",
                          message: "The worker failed without an error schema to decode it.",
                          cause: wireError,
                        }),
                      )
                    }
                    const decoded = request.decodeError(wireError)
                    return decoded._tag === "Ok"
                      ? resultErr(decoded.value as E)
                      : resultErr(
                          new WorkerError({
                            reason: "decode",
                            message: "The worker failure did not match the error schema.",
                            cause: decoded.error,
                          }),
                        )
                  }

                  const unwrapped = unwrapTransfer(raw)
                  const value = shouldClone
                    ? cloneWithTransfer(unwrapped.value, unwrapped.transferList)
                    : unwrapped.value
                  if (request.decodeOutput === undefined) return resultOk(value as A)
                  const decoded = request.decodeOutput(value)
                  return decoded._tag === "Ok"
                    ? resultOk(decoded.value as A)
                    : resultErr(
                        new WorkerError({
                          reason: "decode",
                          message: "The worker output did not match the output schema.",
                          cause: decoded.error,
                        }),
                      )
                } catch (cause) {
                  if (cause instanceof WorkerError) return resultErr(cause)
                  return resultErr(
                    new WorkerError({
                      reason: "thrown",
                      message: messageOf(cause, "The worker threw an unhandled error."),
                      cause: serializeCause(cause),
                    }),
                  )
                } finally {
                  releaseSlot()
                }
              },
              () => {
                controller.abort()
              },
            )
          }),
        callModule: () =>
          makeFx(function* () {
            return yield* new WorkerError({
              reason: "start",
              message:
                "Worker.inlinePool only serves inline Worker.fn tasks; use Worker.inlineLayer for module contracts.",
            })
          }),
        streamModule: () =>
          Stream.async((emit) => {
            emit.fail(
              new WorkerError({
                reason: "start",
                message:
                  "Worker.inlinePool only serves inline Worker.fn tasks; use Worker.inlineLayer for module contracts.",
              }),
            )
          }),
      }

      return {
        maxWorkers,
        stats: fxSync(() => internal.stats()),
        [poolKey]: internal,
      }
    }),
  )
}

const withSnapshot = <A, E, R>(name: string, snapshot: Snapshot, fx: Fx<A, E, R>): Fx<A, E, R> => {
  const logged = Object.keys(snapshot.logFields).length > 0 ? Log.withFields(snapshot.logFields)(fx) : fx
  return snapshot.trace !== undefined ? Trace.span(name, { parent: snapshot.trace, kind: "consumer" })(logged) : logged
}

/**
 * In-process `Layer` for a `Worker.define` contract: runs the real worker
 * `layer`, `Fx`/`Stream` handlers, `structuredClone`, transfer detachment, and
 * schema codecs on the main thread without spawning OS threads.
 */
export function buildInlineModuleLayer<Key extends string, P extends Procedures, R = never, E = never>(
  contract: WorkerTag<Key, P>,
  options: ServeOptions<P, R, E> & { readonly clone?: boolean },
): LayerType<Key, E | WorkerError> {
  const shouldClone = options.clone ?? true
  const { procedures } = contract[contractKey]
  const handlers = options.handlers as Record<string, (input: unknown) => unknown>
  const workerLayer = (options.layer ?? Layer.merge()) as LayerType<R, E>

  return Layer.fx(
    contract,
    makeFx<WorkerService<P>, E | WorkerError, Scope.Key>(function* () {
      const opened = yield* interruptibleAsync<Runtime.Runtime<R>, E | WorkerError>(
        async () => {
          const exit = await Runtime.open(workerLayer)
          switch (exit._tag) {
            case "Ok":
              return resultOk(exit.value)
            case "Err":
              return resultErr(exit.error)
            case "Defect":
              return resultErr(
                new WorkerError({
                  reason: "start",
                  message: messageOf(exit.defect, "Worker layer failed to initialize."),
                  cause: serializeCause(exit.defect),
                }),
              )
            case "Interrupted":
              return resultErr(new WorkerError({ reason: "start", message: "Worker startup was interrupted." }))
          }
        },
        () => undefined,
      )

      const scope = yield* ScopeTag
      yield* scope.addFinalizer(() =>
        interruptibleAsync<void, never>(
          async () => {
            await opened.close()
            return resultOk(undefined)
          },
          () => undefined,
        ),
      )

      const service: Record<string, unknown> = {}

      for (const [name, spec] of Object.entries(procedures)) {
        const proc = spec as AnyProcedureSpec
        const handler = handlers[name]!
        const inputSchema = asSchema(proc.input)
        const errorSchema = proc.error

        const prepareInput = (rawInput: unknown): Result<unknown, WorkerError> => {
          try {
            const { value, transferList } = unwrapTransfer(rawInput)
            let wire = value
            if (inputSchema !== undefined) {
              const encoded = encodeWith(inputSchema, value)
              if (encoded._tag === "Err") {
                return resultErr(
                  new WorkerError({
                    reason: "decode",
                    message: `Worker "${name}" input failed to encode.`,
                    cause: encoded.error,
                  }),
                )
              }
              wire = encoded.value
            }
            const cloned = shouldClone ? cloneWithTransfer(wire, transferList) : wire
            if (inputSchema === undefined) return resultOk(cloned)
            const decoded = decodeWith(inputSchema, cloned)
            if (decoded._tag === "Err") {
              return resultErr(
                new WorkerError({
                  reason: "decode",
                  message: `Worker "${name}" input did not match schema.`,
                  cause: decoded.error,
                }),
              )
            }
            return resultOk(decoded.value)
          } catch (cause) {
            return resultErr(
              cause instanceof WorkerError
                ? cause
                : new WorkerError({
                    reason: "clone",
                    message: messageOf(cause, "Worker input could not be cloned."),
                    cause,
                  }),
            )
          }
        }

        const roundTripOutput = (
          rawOutput: unknown,
          schema: ReturnType<typeof asSchema>,
        ): Result<unknown, WorkerError> => {
          try {
            const { value, transferList } = unwrapTransfer(rawOutput)
            let wire = value
            if (schema !== undefined) {
              const encoded = encodeWith(schema, value)
              if (encoded._tag === "Err") {
                return resultErr(
                  new WorkerError({
                    reason: "decode",
                    message: `Worker "${name}" output failed to encode.`,
                    cause: encoded.error,
                  }),
                )
              }
              wire = encoded.value
            }
            const cloned = shouldClone ? cloneWithTransfer(wire, transferList) : wire
            if (schema === undefined) return resultOk(cloned)
            const decoded = decodeWith(schema, cloned)
            if (decoded._tag === "Err") {
              return resultErr(
                new WorkerError({
                  reason: "decode",
                  message: `Worker "${name}" output did not match schema.`,
                  cause: decoded.error,
                }),
              )
            }
            return resultOk(decoded.value)
          } catch (cause) {
            return resultErr(
              cause instanceof WorkerError
                ? cause
                : new WorkerError({
                    reason: "clone",
                    message: messageOf(cause, "Worker output could not be cloned."),
                    cause,
                  }),
            )
          }
        }

        const roundTripError = (rawError: unknown): Result<never, unknown> => {
          if (errorSchema === undefined) {
            return resultErr(
              new WorkerError({
                reason: "decode",
                message: "The worker failed without an error schema to decode it.",
                cause: rawError,
              }),
            )
          }
          const encoded = encodeWith(errorSchema, rawError)
          if (encoded._tag === "Err") {
            return resultErr(
              new WorkerError({
                reason: "decode",
                message: "The worker failure failed to encode.",
                cause: encoded.error,
              }),
            )
          }
          const cloned = shouldClone ? cloneWithTransfer(encoded.value, []) : encoded.value
          const decoded = decodeWith(errorSchema, cloned)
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

        if (proc._tag === "Call") {
          const outputSchema = asSchema(proc.output)
          service[name] = (rawInput: unknown) =>
            makeFx<unknown, unknown>(function* () {
              const prepared = prepareInput(rawInput)
              if (prepared._tag === "Err") return yield* prepared.error
              const state = yield* getRuntimeState()
              const fx = withSnapshot(name, snapshotState(state), handler(prepared.value) as Fx<unknown, unknown, R>)
              let fiber: ReturnType<Runtime.Runtime<R>["runFork"]> | undefined
              return yield* interruptibleAsync<unknown, unknown>(
                async () => {
                  fiber = opened.runFork(fx)
                  const exit = await fiber.await()
                  switch (exit._tag) {
                    case "Ok":
                      return roundTripOutput(exit.value, outputSchema)
                    case "Err":
                      return roundTripError(exit.error)
                    case "Defect":
                      return resultErr(
                        new WorkerError({
                          reason: "thrown",
                          message: messageOf(exit.defect, "The worker threw an unhandled error."),
                          cause: serializeCause(exit.defect),
                        }),
                      )
                    case "Interrupted":
                      return resultErr(
                        new WorkerError({ reason: "closed", message: "The worker call was interrupted." }),
                      )
                  }
                },
                () => {
                  if (fiber !== undefined) void fiber.interrupt()
                },
              )
            })
        } else {
          const chunkSchema = asSchema(proc.chunk)
          const highWaterMark = proc.highWaterMark ?? 16
          service[name] = (rawInput: unknown): StreamType<unknown, unknown> =>
            Stream.async<unknown, unknown>(
              (emit) =>
                makeFx<() => void, unknown>(function* () {
                  const prepared = prepareInput(rawInput)
                  if (prepared._tag === "Err") return yield* prepared.error
                  const state = yield* getRuntimeState()
                  const source = handler(prepared.value) as StreamType<unknown, unknown, R>
                  let credits = 0
                  let wake: (() => void) | undefined

                  emit.onDemand((more) => {
                    credits += more
                    const fn = wake
                    wake = undefined
                    fn?.()
                  })

                  const waitForCredits = makeFx<void>(function* () {
                    while (credits <= 0) {
                      yield* interruptibleAsync<void, never>(
                        () =>
                          new Promise((resolve) => {
                            wake = () => resolve(resultOk(undefined))
                            if (credits > 0) {
                              wake = undefined
                              resolve(resultOk(undefined))
                            }
                          }),
                        () => {
                          wake = undefined
                        },
                      )
                    }
                  })

                  const runner = withSnapshot(
                    name,
                    snapshotState(state),
                    makeFx<void, unknown, R>(function* () {
                      const innerScope = makeScope()
                      const body = makeFx<void, unknown, R>(function* () {
                        const pull = yield* provideService(ScopeTag, innerScope)(source[streamKey]())
                        while (true) {
                          yield* waitForCredits
                          const next = yield* pull
                          if (next._tag === "None") return
                          const out: Array<unknown> = []
                          for (const item of next.value) {
                            const rt = roundTripOutput(item, chunkSchema)
                            if (rt._tag === "Err") {
                              emit.fail(rt.error)
                              return
                            }
                            out.push(rt.value)
                          }
                          credits -= out.length
                          emit.chunk(out)
                        }
                      })
                      return yield* runLifecycle(body, { run: (exit) => innerScope.close(exit) })
                    }),
                  )

                  const fiber = opened.runFork(runner)
                  void fiber.await().then((exit) => {
                    switch (exit._tag) {
                      case "Ok":
                        emit.end()
                        return undefined
                      case "Err": {
                        const mapped = roundTripError(exit.error)
                        if (mapped._tag === "Err") emit.fail(mapped.error)
                        return undefined
                      }
                      case "Defect":
                        emit.fail(
                          new WorkerError({
                            reason: "thrown",
                            message: messageOf(exit.defect, "The worker threw an unhandled error."),
                            cause: serializeCause(exit.defect),
                          }),
                        )
                        return undefined
                      case "Interrupted":
                        return undefined
                    }
                  })

                  return () => {
                    void fiber.interrupt()
                  }
                }),
              { bufferSize: highWaterMark },
            )
        }
      }

      return service as WorkerService<P>
    }),
  )
}

/* oxlint-enable no-unsafe-type-assertion */
