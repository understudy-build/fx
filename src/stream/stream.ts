/**
 * Pull-based, scoped streams integrated with `Fx` and `Scope`.
 *
 * **Mental model**
 * - A `Stream<A, E, R>` describes a lazy sequence of chunks. Nothing runs until
 *   a runner (`runCollect`, `runDrain`, `runForEach`, `runFold`) executes it.
 * - Resources acquired while opening or pulling a stream register on its
 *   `Scope` and release in LIFO order on end, error, early `take`, or fiber
 *   interruption.
 *
 * **Quickstart**
 *
 * @example
 * ```ts
 * import { Fx, Stream, pipe } from "@understudy-build/fx"
 *
 * const doubled = pipe(
 *   Stream.fromIterable([1, 2, 3, 4]),
 *   Stream.filter((n) => n % 2 === 0),
 *   Stream.map((n) => n * 10),
 *   Stream.runCollect,
 * )
 * const exit = Fx.runSync(doubled)
 * // => { _tag: "Ok", value: [20, 40] }
 * ```
 *
 * @module
 */
import type { Exit } from "../exit/exit.ts"
import { ok as exitOk } from "../exit/exit.ts"
import type { Finalizer, Release } from "../fx/fx.lifecycle.ts"
import { makeFx, sync as fxSync } from "../fx/fx.make.ts"
import {
  captureExit,
  forkFiber,
  getRuntimeState,
  interruptibleAsync,
  replayExit,
  runLifecycle,
  runRoot,
  uninterruptible,
} from "../fx/fx.runtime.ts"
import type { RuntimeFiber } from "../fx/fx.runtime.ts"
import { promise as fxPromise, tryPromise as fxTryPromise } from "../fx/fx.ts"
import type { Fx } from "../fx/fx.types.ts"
import { none, some } from "../option/option.ts"
import type { Option } from "../option/option.types.ts"
import { service as provideService } from "../provide/provide.ts"
import type { Concurrency } from "../queue/queue.types.ts"
import { ok as resultOk } from "../result/result.ts"
import { Tag as ScopeTag, make as makeScope } from "../scope/scope.ts"
import type { Key as ScopeKey } from "../scope/scope.ts"
import { dual } from "../shared/dual.ts"
import { streamKey } from "./stream.types.ts"
import type { AsyncEmit, AsyncOptions, FlatMapOptions, MapFxOptions, Pull, Stream } from "./stream.types.ts"

export type {
  AsyncEmit,
  AsyncOptions,
  ErrorOf,
  FlatMapOptions,
  MapFxOptions,
  Pull,
  RequirementsOf,
  Stream,
  ValueOf,
} from "./stream.types.ts"

/* oxlint-disable no-unsafe-type-assertion, no-await-in-loop -- Stream combinators erase internal fiber channels and settle concurrent pulls sequentially. */

const makeStream = <A, E = never, R = never>(open: () => Fx<Pull<A, E, R>, E, R | ScopeKey>): Stream<A, E, R> => ({
  _tag: "Stream",
  [streamKey]: open,
})

/** Check whether a value is a `Stream`. */
export const is = (value: unknown): value is Stream<unknown, unknown, unknown> =>
  typeof value === "object" && value !== null && "_tag" in value && value._tag === "Stream" && streamKey in value

const isStreamArg = (args: IArguments): boolean => is(args[0])

/** An empty stream that ends immediately without emitting values. */
export const empty: Stream<never> = makeStream(() => fxSync(() => fxSync(() => none<ReadonlyArray<never>>())))

/** Build a stream from explicit values. */
export const of = <A>(...values: ReadonlyArray<A>): Stream<A> => fromIterable(values)

/** Build a stream from any synchronous `Iterable`. Closes the iterator on early exit. */
export const fromIterable = <A>(iterable: Iterable<A>): Stream<A> =>
  makeStream(() =>
    makeFx<Pull<A, never, never>, never, ScopeKey>(function* () {
      if (Array.isArray(iterable)) {
        const items = iterable as ReadonlyArray<A>
        let emitted = false
        return fxSync(() => {
          if (emitted || items.length === 0) return none()
          emitted = true
          return some(items)
        })
      }
      const iterator = iterable[Symbol.iterator]()
      let done = false
      const scope = yield* ScopeTag
      yield* scope.addFinalizer(() =>
        fxSync(() => {
          if (!done) {
            done = true
            iterator.return?.()
          }
        }),
      )
      return fxSync(() => {
        if (done) return none()
        const next = iterator.next()
        if (next.done === true) {
          done = true
          return none()
        }
        return some([next.value])
      })
    }),
  )

/** Build a stream from an `AsyncIterable`. Pass `onError` to map rejections into `E`. */
export function fromAsyncIterable<A>(iterable: AsyncIterable<A>): Stream<A>
export function fromAsyncIterable<A, E>(iterable: AsyncIterable<A>, onError: (cause: unknown) => E): Stream<A, E>
export function fromAsyncIterable<A, E = never>(
  iterable: AsyncIterable<A>,
  onError?: (cause: unknown) => E,
): Stream<A, E> {
  return makeStream(() =>
    makeFx<Pull<A, E, never>, E, ScopeKey>(function* () {
      const iterator = iterable[Symbol.asyncIterator]()
      let done = false
      const scope = yield* ScopeTag
      yield* scope.addFinalizer(() =>
        fxPromise(async () => {
          if (!done) {
            done = true
            await iterator.return?.()
          }
        }),
      )
      return makeFx<Option<ReadonlyArray<A>>, E>(function* () {
        if (done) return none()
        const next =
          onError === undefined
            ? yield* fxPromise(() => iterator.next())
            : yield* fxTryPromise({ try: () => iterator.next(), catch: onError })
        if (next.done === true) {
          done = true
          return none()
        }
        return some([next.value])
      })
    }),
  )
}

/** Build a stream from a Web `ReadableStream`. Cancels and unlocks the reader on scope close. */
export function fromReadableStream<A>(readable: ReadableStream<A>): Stream<A>
export function fromReadableStream<A, E>(readable: ReadableStream<A>, onError: (cause: unknown) => E): Stream<A, E>
export function fromReadableStream<A, E = never>(
  readable: ReadableStream<A>,
  onError?: (cause: unknown) => E,
): Stream<A, E> {
  return makeStream(() =>
    makeFx<Pull<A, E, never>, E, ScopeKey>(function* () {
      const reader = readable.getReader()
      let done = false
      const scope = yield* ScopeTag
      yield* scope.addFinalizer(() =>
        fxPromise(async () => {
          try {
            if (!done) {
              done = true
              await reader.cancel()
            }
          } finally {
            reader.releaseLock()
          }
        }),
      )
      return makeFx<Option<ReadonlyArray<A>>, E>(function* () {
        if (done) return none()
        const next =
          onError === undefined
            ? yield* fxPromise(() => reader.read())
            : yield* fxTryPromise({ try: () => reader.read(), catch: onError })
        if (next.done) {
          done = true
          return none()
        }
        return some([next.value])
      })
    }),
  )
}

/** Build a pull-driven stream from an initial state and an effectful step function. */
export const unfold = <S, A, E = never, R = never>(
  seed: S,
  step: (state: S) => Fx<Option<readonly [A, S]>, E, R>,
): Stream<A, E, R> =>
  makeStream(() =>
    fxSync<Pull<A, E, R>>(() => {
      let state = seed
      let done = false
      return makeFx<Option<ReadonlyArray<A>>, E, R>(function* () {
        if (done) return none()
        const next = yield* step(state)
        if (next._tag === "None") {
          done = true
          return none()
        }
        const [value, nextState] = next.value
        state = nextState
        return some([value])
      })
    }),
  )

/** Acquire a resource as a one-element stream and release it when the stream scope closes. */
export const acquireRelease = <Resource, E, RAcquire, RRelease>(
  acquire: Fx<Resource, E, RAcquire>,
  release: Release<Resource, unknown, unknown, RRelease>,
): Stream<Resource, E, RAcquire | RRelease> =>
  makeStream(() =>
    makeFx<Pull<Resource, E, RAcquire | RRelease>, E, RAcquire | RRelease | ScopeKey>(function* () {
      const scope = yield* ScopeTag
      const resource = yield* uninterruptible(
        makeFx<Resource, E, RAcquire | RRelease>(function* () {
          const acquired = yield* acquire
          yield* scope.addFinalizer((exit) => release(acquired, exit))
          return acquired
        }),
      )
      let emitted = false
      return fxSync(() => {
        if (emitted) return none()
        emitted = true
        return some([resource])
      })
    }),
  )

type AsyncTerminal<E> =
  | { readonly _tag: "End" }
  | { readonly _tag: "Fail"; readonly error: E }
  | { readonly _tag: "Defect"; readonly cause: unknown }

/**
 * Bridge a push or callback source into a pull-based stream.
 *
 * `emit.onDemand(listener)` receives initial `bufferSize` credits and fresh
 * credits each time queued chunks are pulled, enabling credit-based
 * backpressure for sources such as worker ports.
 */
export const async = <A, E = never, R = never>(
  register: (emit: AsyncEmit<A, E>) => void | (() => void) | Fx<void | (() => void), E, R>,
  options?: AsyncOptions,
): Stream<A, E, R> => {
  const bufferSize = options?.bufferSize ?? 16
  if (!Number.isInteger(bufferSize) || bufferSize < 1) {
    throw new RangeError(`Stream.async expects bufferSize to be a positive integer, got ${bufferSize}.`)
  }
  return makeStream(() =>
    makeFx<Pull<A, E, never>, E, R | ScopeKey>(function* () {
      const queue: Array<ReadonlyArray<A>> = []
      let terminal: AsyncTerminal<E> | undefined
      let closed = false
      let demandListener: ((credits: number) => void) | undefined
      let pendingCredits = bufferSize
      let waiter: ((exit: Exit<Option<ReadonlyArray<A>>, E>) => void) | undefined
      const controller = new AbortController()

      const notifyDemand = (credits: number) => {
        if (closed || credits <= 0) return
        if (demandListener !== undefined) {
          demandListener(credits)
        } else {
          pendingCredits += credits
        }
      }

      const flush = () => {
        if (waiter === undefined) return
        if (queue.length > 0) {
          const chunk = queue.shift()!
          const resolve = waiter
          waiter = undefined
          notifyDemand(chunk.length)
          resolve(exitOk(some(chunk)))
          return
        }
        if (terminal !== undefined) {
          const resolve = waiter
          waiter = undefined
          switch (terminal._tag) {
            case "End":
              resolve(exitOk(none()))
              break
            case "Fail":
              resolve({ _tag: "Err", error: terminal.error })
              break
            case "Defect":
              resolve({ _tag: "Defect", defect: terminal.cause })
              break
          }
        }
      }

      const emit: AsyncEmit<A, E> = {
        chunk(values) {
          if (closed || terminal !== undefined) return false
          if (values.length === 0) return true
          queue.push(values)
          flush()
          return true
        },
        single(value) {
          return emit.chunk([value])
        },
        end() {
          if (closed || terminal !== undefined) return
          terminal = { _tag: "End" }
          flush()
        },
        fail(error) {
          if (closed || terminal !== undefined) return
          terminal = { _tag: "Fail", error }
          flush()
        },
        defect(cause) {
          if (closed || terminal !== undefined) return
          terminal = { _tag: "Defect", cause }
          flush()
        },
        signal: controller.signal,
        onDemand(listener) {
          demandListener = listener
          if (!closed && pendingCredits > 0) {
            const credits = pendingCredits
            pendingCredits = 0
            listener(credits)
          }
        },
      }

      let cleanup: (() => void) | undefined
      const scope = yield* ScopeTag
      yield* scope.addFinalizer(() =>
        fxSync(() => {
          closed = true
          controller.abort()
          if (waiter !== undefined) {
            const resolve = waiter
            waiter = undefined
            resolve(exitOk(none()))
          }
          cleanup?.()
        }),
      )

      const registered = register(emit)
      if (typeof registered === "function") {
        cleanup = registered
      } else if (registered !== undefined) {
        const result = yield* registered
        if (typeof result === "function") cleanup = result
      }

      return makeFx<Option<ReadonlyArray<A>>, E>(function* () {
        if (queue.length > 0) {
          const chunk = queue.shift()!
          notifyDemand(chunk.length)
          return some(chunk)
        }
        if (terminal !== undefined) {
          switch (terminal._tag) {
            case "End":
              return none()
            case "Fail":
              return yield* replayExit<never, E>({ _tag: "Err", error: terminal.error })
            case "Defect":
              return yield* replayExit<never, never>({ _tag: "Defect", defect: terminal.cause })
          }
        }
        if (closed) return none()
        const exit = yield* interruptibleAsync<Exit<Option<ReadonlyArray<A>>, E>, never>(
          () =>
            new Promise((resolve) => {
              waiter = (outcome) => resolve(resultOk(outcome))
              flush()
            }),
          () => {
            waiter = undefined
          },
        )
        return yield* replayExit(exit)
      })
    }),
  )
}

/** Transform each element synchronously. */
export const map: {
  <A, E, R, B>(self: Stream<A, E, R>, f: (value: A) => B): Stream<B, E, R>
  <A, B>(f: (value: A) => B): <E, R>(self: Stream<A, E, R>) => Stream<B, E, R>
} = dual(2, <A, E, R, B>(self: Stream<A, E, R>, f: (value: A) => B): Stream<B, E, R> =>
  makeStream(() =>
    makeFx<Pull<B, E, R>, E, R | ScopeKey>(function* () {
      const pull = yield* self[streamKey]()
      return makeFx<Option<ReadonlyArray<B>>, E, R>(function* () {
        const next = yield* pull
        if (next._tag === "None") return none()
        return some(next.value.map(f))
      })
    }),
  ),
)

/** Keep elements matching a predicate or type guard. */
export const filter: {
  <A, E, R, B extends A>(self: Stream<A, E, R>, predicate: (value: A) => value is B): Stream<B, E, R>
  <A, E, R>(self: Stream<A, E, R>, predicate: (value: A) => boolean): Stream<A, E, R>
  <A, B extends A>(predicate: (value: A) => value is B): <E, R>(self: Stream<A, E, R>) => Stream<B, E, R>
  <A>(predicate: (value: A) => boolean): <E, R>(self: Stream<A, E, R>) => Stream<A, E, R>
} = dual(2, <A, E, R>(self: Stream<A, E, R>, predicate: (value: A) => boolean): Stream<A, E, R> =>
  makeStream(() =>
    makeFx<Pull<A, E, R>, E, R | ScopeKey>(function* () {
      const pull = yield* self[streamKey]()
      return makeFx<Option<ReadonlyArray<A>>, E, R>(function* () {
        while (true) {
          const next = yield* pull
          if (next._tag === "None") return none()
          const kept = next.value.filter(predicate)
          if (kept.length > 0) return some(kept)
        }
      })
    }),
  ),
)

/** Emit at most `count` elements, then end and close upstream's scope. */
export const take: {
  <A, E, R>(self: Stream<A, E, R>, count: number): Stream<A, E, R>
  (count: number): <A, E, R>(self: Stream<A, E, R>) => Stream<A, E, R>
} = dual(2, <A, E, R>(self: Stream<A, E, R>, count: number): Stream<A, E, R> => {
  if (!Number.isInteger(count) || count < 0) {
    throw new RangeError(`Stream.take expects a non-negative integer, got ${count}.`)
  }
  if (count === 0) return empty
  return makeStream(() =>
    makeFx<Pull<A, E, R>, E, R | ScopeKey>(function* () {
      const pull = yield* self[streamKey]()
      let remaining = count
      return makeFx<Option<ReadonlyArray<A>>, E, R>(function* () {
        if (remaining <= 0) return none()
        const next = yield* pull
        if (next._tag === "None") return none()
        if (next.value.length <= remaining) {
          remaining -= next.value.length
          return next
        }
        const sliced = next.value.slice(0, remaining)
        remaining = 0
        return some(sliced)
      })
    }),
  )
})

/** Run an effectful side-effect for each element while passing the element through. */
export const tap: {
  <A, E, R, E2, R2>(self: Stream<A, E, R>, f: (value: A) => Fx<unknown, E2, R2>): Stream<A, E | E2, R | R2>
  <A, E2, R2>(f: (value: A) => Fx<unknown, E2, R2>): <E, R>(self: Stream<A, E, R>) => Stream<A, E | E2, R | R2>
} = dual(2, <A, E, R, E2, R2>(self: Stream<A, E, R>, f: (value: A) => Fx<unknown, E2, R2>): Stream<A, E | E2, R | R2> =>
  makeStream(() =>
    makeFx<Pull<A, E | E2, R | R2>, E | E2, R | R2 | ScopeKey>(function* () {
      const pull = yield* self[streamKey]()
      return makeFx<Option<ReadonlyArray<A>>, E | E2, R | R2>(function* () {
        const next = yield* pull
        if (next._tag === "None") return none()
        for (const item of next.value) yield* f(item)
        return next
      })
    }),
  ),
)

/** Register a finalizer on the stream's scope. */
export const ensuring: {
  <A, E, R, R2>(self: Stream<A, E, R>, finalizer: Finalizer<unknown, unknown, R2>): Stream<A, E, R | R2>
  <R2>(finalizer: Finalizer<unknown, unknown, R2>): <A, E, R>(self: Stream<A, E, R>) => Stream<A, E, R | R2>
} = dual(2, <A, E, R, R2>(self: Stream<A, E, R>, finalizer: Finalizer<unknown, unknown, R2>): Stream<A, E, R | R2> =>
  makeStream(() =>
    makeFx<Pull<A, E, R>, E, R | R2 | ScopeKey>(function* () {
      const scope = yield* ScopeTag
      yield* scope.addFinalizer(finalizer)
      return yield* self[streamKey]()
    }),
  ),
)

const parseConcurrency = (name: string, concurrency: Concurrency | undefined): number => {
  if (concurrency === undefined) return 1
  if (concurrency === "unbounded") return Number.POSITIVE_INFINITY
  if (Number.isInteger(concurrency) && concurrency >= 1) return concurrency
  throw new RangeError(`${name} expects concurrency to be a positive integer or "unbounded", got ${concurrency}.`)
}

type Slot<B, E> = {
  readonly fiber: RuntimeFiber<B, E>
  exit: Exit<B, E> | undefined
}

/**
 * Map each element with an effect `f`, preserving input order.
 *
 * `concurrency` defaults to `1` (sequential). With `concurrency > 1`, at most
 * `concurrency` effects run in flight at once with pull backpressure; the first
 * failure interrupts remaining in-flight fibers immediately.
 */
export const mapFx: {
  <A, E, R, B, E2, R2>(
    self: Stream<A, E, R>,
    f: (value: A) => Fx<B, E2, R2>,
    options?: MapFxOptions,
  ): Stream<B, E | E2, R | R2>
  <A, B, E2, R2>(
    f: (value: A) => Fx<B, E2, R2>,
    options?: MapFxOptions,
  ): <E, R>(self: Stream<A, E, R>) => Stream<B, E | E2, R | R2>
} = dual(
  isStreamArg,
  <A, E, R, B, E2, R2>(
    self: Stream<A, E, R>,
    f: (value: A) => Fx<B, E2, R2>,
    options?: MapFxOptions,
  ): Stream<B, E | E2, R | R2> => {
    const limit = parseConcurrency("Stream.mapFx", options?.concurrency)
    if (limit === 1) {
      return makeStream(() =>
        makeFx<Pull<B, E | E2, R | R2>, E | E2, R | R2 | ScopeKey>(function* () {
          const pull = yield* self[streamKey]()
          return makeFx<Option<ReadonlyArray<B>>, E | E2, R | R2>(function* () {
            const next = yield* pull
            if (next._tag === "None") return none()
            const out: Array<B> = []
            for (const item of next.value) out.push(yield* f(item))
            return some(out)
          })
        }),
      )
    }

    return makeStream(() =>
      makeFx<Pull<B, E | E2, R | R2>, E | E2, R | R2 | ScopeKey>(function* () {
        const pull = yield* self[streamKey]()
        const scope = yield* ScopeTag
        const buffer: Array<A> = []
        const inFlight: Array<Slot<B, E2>> = []
        let upstreamDone = false

        yield* scope.addFinalizer(() =>
          fxPromise(async () => {
            const active = inFlight.splice(0)
            await Promise.allSettled(active.map((slot) => slot.fiber.interrupt()))
          }),
        )

        const fill = makeFx<void, E, R | R2>(function* () {
          while (!upstreamDone && inFlight.length < limit) {
            if (buffer.length === 0) {
              const next = yield* pull
              if (next._tag === "None") {
                upstreamDone = true
                break
              }
              for (const item of next.value) buffer.push(item)
              if (limit === Number.POSITIVE_INFINITY) {
                // Fork the current chunk without pulling ahead into an infinite source.
                while (buffer.length > 0) {
                  const item = buffer.shift()!
                  const fiber = yield* forkFiber(f(item), false)
                  const slot: Slot<B, E2> = { fiber, exit: undefined }
                  void fiber.await().then((exit) => {
                    slot.exit = exit
                    return undefined
                  })
                  inFlight.push(slot)
                }
                break
              }
            }
            if (buffer.length > 0) {
              const item = buffer.shift()!
              const fiber = yield* forkFiber(f(item), false)
              const slot: Slot<B, E2> = { fiber, exit: undefined }
              void fiber.await().then((exit) => {
                slot.exit = exit
                return undefined
              })
              inFlight.push(slot)
            }
          }
        })

        return makeFx<Option<ReadonlyArray<B>>, E | E2, R | R2>(function* () {
          yield* fill
          if (inFlight.length === 0) return none()

          const outcome = yield* interruptibleAsync<Exit<ReadonlyArray<B>, E2>, never>(
            async () => {
              while (inFlight.length > 0) {
                const failed = inFlight.find((slot) => slot.exit !== undefined && slot.exit._tag !== "Ok")
                if (failed !== undefined) {
                  const exit = failed.exit!
                  const others = inFlight.splice(0)
                  await Promise.allSettled(others.map((slot) => slot.fiber.interrupt()))
                  return resultOk(exit as Exit<ReadonlyArray<B>, E2>)
                }
                if (inFlight[0]!.exit !== undefined) {
                  const ready: Array<B> = []
                  while (inFlight.length > 0 && inFlight[0]!.exit !== undefined) {
                    const head = inFlight.shift()!
                    if (head.exit!._tag !== "Ok") {
                      const others = inFlight.splice(0)
                      await Promise.allSettled(others.map((slot) => slot.fiber.interrupt()))
                      return resultOk(head.exit as Exit<ReadonlyArray<B>, E2>)
                    }
                    ready.push(head.exit!.value)
                  }
                  return resultOk(exitOk(ready))
                }
                await Promise.race(inFlight.filter((slot) => slot.exit === undefined).map((slot) => slot.fiber.await()))
              }
              return resultOk(exitOk([]))
            },
            () => {
              for (const slot of inFlight) void slot.fiber.interrupt()
            },
          )

          const values = yield* replayExit(outcome)
          return values.length === 0 ? none() : some(values)
        })
      }),
    )
  },
)

/** Map each element to an inner stream and flatten sequentially (or with bounded concurrency). */
export const flatMap: {
  <A, E, R, B, E2, R2>(
    self: Stream<A, E, R>,
    f: (value: A) => Stream<B, E2, R2>,
    options?: FlatMapOptions,
  ): Stream<B, E | E2, R | R2>
  <A, B, E2, R2>(
    f: (value: A) => Stream<B, E2, R2>,
    options?: FlatMapOptions,
  ): <E, R>(self: Stream<A, E, R>) => Stream<B, E | E2, R | R2>
} = dual(
  isStreamArg,
  <A, E, R, B, E2, R2>(
    self: Stream<A, E, R>,
    f: (value: A) => Stream<B, E2, R2>,
    options?: FlatMapOptions,
  ): Stream<B, E | E2, R | R2> => {
    const limit = parseConcurrency("Stream.flatMap", options?.concurrency)
    if (limit === 1) {
      return makeStream(() =>
        makeFx<Pull<B, E | E2, R | R2>, E | E2, R | R2 | ScopeKey>(function* () {
          const outerPull = yield* self[streamKey]()
          const outerScope = yield* ScopeTag
          const outerQueue: Array<A> = []
          let current: { readonly scope: ReturnType<typeof makeScope>; readonly pull: Pull<B, E2, R2> } | undefined

          return makeFx<Option<ReadonlyArray<B>>, E | E2, R | R2>(function* () {
            while (true) {
              if (current !== undefined) {
                const next = yield* current.pull
                if (next._tag === "Some") return next
                const closing = current.scope
                current = undefined
                yield* closing.close()
              }
              if (outerQueue.length === 0) {
                const outer = yield* outerPull
                if (outer._tag === "None") return none()
                for (const item of outer.value) outerQueue.push(item)
              }
              const item = outerQueue.shift()!
              const innerScope = outerScope.fork()
              const innerPull = yield* provideService(ScopeTag, innerScope)(f(item)[streamKey]())
              current = { scope: innerScope, pull: innerPull }
            }
          })
        }),
      )
    }

    // Concurrent flatMap: collect chunks from up to `limit` active inner streams in arrival order.
    return makeStream(() =>
      makeFx<Pull<B, E | E2, R | R2>, E | E2, R | R2 | ScopeKey>(function* () {
        const outerPull = yield* self[streamKey]()
        const outerScope = yield* ScopeTag
        const ready: Array<ReadonlyArray<B>> = []
        const active = new Set<RuntimeFiber<void, E2>>()
        let waiter: (() => void) | undefined
        let failure: Exit<never, E | E2> | undefined
        let outerDone = false

        const wake = () => {
          const resolve = waiter
          waiter = undefined
          resolve?.()
        }

        const pump = yield* forkFiber(
          makeFx<void, E | E2, R | R2>(function* () {
            const startInner = (item: A) =>
              makeFx<void, never, R2>(function* () {
                const innerScope = outerScope.fork()
                const inner = runLifecycle(
                  makeFx<void, E2, R2>(function* () {
                    const innerPull = yield* provideService(ScopeTag, innerScope)(f(item)[streamKey]())
                    while (failure === undefined) {
                      const next = yield* innerPull
                      if (next._tag === "None") break
                      ready.push(next.value)
                      wake()
                    }
                  }),
                  { run: (exit) => innerScope.close(exit) },
                )
                const fiber = yield* forkFiber(inner, true)
                active.add(fiber)
                void fiber.await().then((exit) => {
                  active.delete(fiber)
                  if (exit._tag !== "Ok" && failure === undefined) {
                    failure = exit
                    for (const other of active) void other.interrupt()
                  }
                  wake()
                  return undefined
                })
              })

            while (failure === undefined) {
              const next = yield* captureExit(outerPull)
              if (next._tag !== "Ok") {
                failure = next
                for (const other of active) void other.interrupt()
                wake()
                return
              }
              if (next.value._tag === "None") {
                outerDone = true
                wake()
                return
              }
              for (const item of next.value.value) {
                while (active.size >= limit && failure === undefined) {
                  yield* interruptibleAsync<void, never>(
                    () =>
                      new Promise((resolve) => {
                        void Promise.race([...active].map((fiber) => fiber.await())).then(() =>
                          resolve(resultOk(undefined)),
                        )
                      }),
                    () => undefined,
                  )
                }
                if (failure !== undefined) break
                yield* startInner(item)
              }
            }
          }),
          false,
        )

        yield* outerScope.addFinalizer(() =>
          fxPromise(async () => {
            await pump.interrupt()
            await Promise.allSettled([...active].map((fiber) => fiber.interrupt()))
          }),
        )

        return makeFx<Option<ReadonlyArray<B>>, E | E2, R | R2>(function* () {
          while (true) {
            if (ready.length > 0) return some(ready.shift()!)
            if (failure !== undefined) return yield* replayExit(failure)
            if (outerDone && active.size === 0) return none()
            yield* interruptibleAsync<void, never>(
              () =>
                new Promise((resolve) => {
                  waiter = () => resolve(resultOk(undefined))
                  if (ready.length > 0 || failure !== undefined || (outerDone && active.size === 0)) wake()
                }),
              () => {
                waiter = undefined
              },
            )
          }
        })
      }),
    )
  },
)

const withScope = <A, E, R, Out, EOut, ROut>(
  stream: Stream<A, E, R>,
  consume: (pull: Pull<A, E, R>) => Fx<Out, E | EOut, R | ROut>,
): Fx<Out, E | EOut, R | ROut> =>
  makeFx<Out, E | EOut, R | ROut>(function* () {
    const scope = makeScope()
    const body = makeFx<Out, E | EOut, R | ROut>(function* () {
      const pull = yield* provideService(ScopeTag, scope)(stream[streamKey]())
      return yield* consume(pull)
    })
    return yield* runLifecycle(body, {
      run: (exit) => scope.close(exit),
    })
  })

/** Collect every element of a stream into an array. */
export const runCollect = <A, E, R>(stream: Stream<A, E, R>): Fx<Array<A>, E, R> =>
  withScope(stream, (pull) =>
    makeFx<Array<A>, E, R>(function* () {
      const out: Array<A> = []
      while (true) {
        const next = yield* pull
        if (next._tag === "None") return out
        for (const item of next.value) out.push(item)
      }
    }),
  )

/** Run a stream to completion, discarding emitted values. */
export const runDrain = <A, E, R>(stream: Stream<A, E, R>): Fx<void, E, R> =>
  withScope(stream, (pull) =>
    makeFx<void, E, R>(function* () {
      while (true) {
        const next = yield* pull
        if (next._tag === "None") return
      }
    }),
  )

/** Run an effectful callback for each emitted element. */
export const runForEach: {
  <A, E, R, E2, R2>(self: Stream<A, E, R>, f: (value: A) => Fx<unknown, E2, R2>): Fx<void, E | E2, R | R2>
  <A, E2, R2>(f: (value: A) => Fx<unknown, E2, R2>): <E, R>(self: Stream<A, E, R>) => Fx<void, E | E2, R | R2>
} = dual(2, <A, E, R, E2, R2>(self: Stream<A, E, R>, f: (value: A) => Fx<unknown, E2, R2>): Fx<void, E | E2, R | R2> =>
  withScope(self, (pull) =>
    makeFx<void, E | E2, R | R2>(function* () {
      while (true) {
        const next = yield* pull
        if (next._tag === "None") return
        for (const item of next.value) yield* f(item)
      }
    }),
  ),
)

/** Fold every element of a stream into a single accumulated value. */
export const runFold: {
  <A, E, R, B>(self: Stream<A, E, R>, initial: B, f: (acc: B, value: A) => B): Fx<B, E, R>
  <A, B>(initial: B, f: (acc: B, value: A) => B): <E, R>(self: Stream<A, E, R>) => Fx<B, E, R>
} = dual(3, <A, E, R, B>(self: Stream<A, E, R>, initial: B, f: (acc: B, value: A) => B): Fx<B, E, R> =>
  withScope(self, (pull) =>
    makeFx<B, E, R>(function* () {
      let acc = initial
      while (true) {
        const next = yield* pull
        if (next._tag === "None") return acc
        for (const item of next.value) acc = f(acc, item)
      }
    }),
  ),
)

/**
 * Expose a stream as a standard `AsyncIterable` backed by the calling fiber's
 * captured services. Breaking out of `for await` closes the stream's scope.
 *
 * Errors (`Err`) and defects (`Defect`) reject the iterator's `next()` promise.
 */
export const toAsyncIterable = <A, E, R>(stream: Stream<A, E, R>): Fx<AsyncIterable<A>, never, R> =>
  makeFx<AsyncIterable<A>, never, R>(function* () {
    const state = yield* getRuntimeState()
    return {
      [Symbol.asyncIterator](): AsyncIterator<A> {
        const scope = makeScope()
        let pull: Pull<A, E, R> | undefined
        let buffer: Array<A> = []
        let closed = false

        const closeScope = async (exit: Exit<unknown, unknown> = exitOk(undefined)) => {
          if (closed) return
          closed = true
          await runRoot(scope.close(exit), state).await()
        }

        const throwExit = (exit: Exclude<Exit<unknown, unknown>, { readonly _tag: "Ok" }>): never => {
          switch (exit._tag) {
            case "Err":
              throw exit.error
            case "Defect":
              throw exit.defect
            case "Interrupted":
              throw new Error("Stream iteration was interrupted.")
          }
        }

        return {
          async next(): Promise<IteratorResult<A>> {
            while (true) {
              if (buffer.length > 0) return { done: false, value: buffer.shift()! }
              if (closed) return { done: true, value: undefined }
              if (pull === undefined) {
                const opened = await runRoot(provideService(ScopeTag, scope)(stream[streamKey]()), state).await()
                if (opened._tag !== "Ok") {
                  await closeScope(opened)
                  return throwExit(opened)
                }
                pull = opened.value
              }
              const step = await runRoot(pull, state).await()
              if (step._tag !== "Ok") {
                await closeScope(step)
                return throwExit(step)
              }
              if (step.value._tag === "None") {
                await closeScope()
                return { done: true, value: undefined }
              }
              buffer = [...step.value.value]
            }
          },
          async return(): Promise<IteratorResult<A>> {
            await closeScope()
            return { done: true, value: undefined }
          },
          async throw(cause: unknown): Promise<IteratorResult<A>> {
            await closeScope({ _tag: "Defect", defect: cause })
            throw cause
          },
        }
      },
    }
  })

/* oxlint-enable no-unsafe-type-assertion, no-await-in-loop */
