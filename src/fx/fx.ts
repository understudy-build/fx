/**
 * Lightweight effect runtime with typed success, error, and requirement channels.
 *
 * **Mental model**
 * - `Fx<A, E, R>` models computations that may fail and require services.
 * - Build with ordinary `Fx.gen` generators and lift Promises with `Fx.promise` or `Fx.tryPromise`.
 * - Provide `R` with `Layer`/`Provide`, then choose `Fx.runSync` or `Fx.runPromise` explicitly.
 *
 * **Common tasks**
 * - Create workflows with `Fx.gen`.
 * - Execute existing effects with `Fx.runSync` or `Fx.runPromise`.
 * - Retry with `Fx.retry` and match outcomes with `Data.match`.
 *
 * **Gotchas**
 * - Dependencies (`R`) must be provided before execution.
 * - Both terminals return `Exit`, not raw values; `runPromise` wraps it in a Promise.
 * - `runSync` reports an `AsyncBoundaryError` defect if the workflow reaches suspended work.
 *
 * **Quickstart**
 *
 * @example
 * ```ts
 * import { Fx } from "@understudy-build/fx"
 *
 * const program = Fx.gen(function* () {
 *   const value = yield* Fx.ok(2)
 *   return value + 1
 * })
 * const exit = Fx.runSync(program)
 * // => { _tag: "Ok", value: 3 }
 * ```
 *
 * @module
 */
import { from as durationFrom } from "../duration/duration.ts"
import type { Input as DurationInput } from "../duration/duration.ts"
import { withFields as logWithFields, withTiming as logWithTiming } from "../log/log.ts"
import type { Fields as LogFields } from "../log/log.ts"
import { withLifecycle as withOperationLifecycle } from "../operation/operation.runtime.ts"
import { ok as resultOk, err as resultErr } from "../result/result.ts"
import type { Result as ResultType } from "../result/result.types.ts"
import type { Retry as RetrySchedule } from "../schedule/schedule.ts"
import type { Tag as ServiceTag } from "../service/service.ts"
import { dual } from "../shared/dual.ts"
import { span as traceSpan } from "../trace/trace.ts"
import type { Link as SpanLink, SpanKind, SpanOptions } from "../trace/trace.ts"
import { forEach as fxForEach, forEachDiscard as fxForEachDiscard } from "./foreach.ts"
import {
  acquireRelease as fxAcquireRelease,
  acquireUseRelease as fxAcquireUseRelease,
  ensuring as fxEnsuring,
} from "./fx.lifecycle.ts"
import { makeFx, sync as fxSync, void_ as fxVoid } from "./fx.make.ts"
import {
  captureExit as runtimeCaptureExit,
  forkFiber,
  interruptibleAsync,
  runFork as runtimeRunFork,
  runSync as runtimeRunSync,
  runPromise as runtimeRunPromise,
  replayExit as runtimeReplayExit,
  yieldNow as runtimeYieldNow,
} from "./fx.runtime.ts"
import type { RuntimeFiber } from "./fx.runtime.ts"
import type { Fx, ValueOf, ErrorOf, RequirementsOf } from "./fx.types.ts"
import { AllFailedError as fxAllFailedError, firstSuccess as fxFirstSuccess, race as fxRace } from "./race.ts"
export type { Finalizer, Release } from "./fx.lifecycle.ts"
export { AsyncBoundaryError } from "./fx.runtime.ts"
export type { RunOptions } from "./fx.runtime.ts"
export type { Concurrency } from "../queue/queue.types.ts"
export {
  /**
   * Re-exported core Fx protocol type.
   *
   * @example
   * ```ts
   * import { Fx } from "@understudy-build/fx"
   *
   * type Example = Fx.Fx<unknown, unknown, unknown>
   * ```
   *
   */
  type Fx,
} from "./fx.types.ts"
export {
  /**
   * Re-exported helper extracting Fx success type.
   *
   * @example
   * ```ts
   * import { Fx } from "@understudy-build/fx"
   *
   * type Example = Fx.ValueOf<Fx.Fx<number>>
   * ```
   *
   */
  type ValueOf,
} from "./fx.types.ts"
export {
  /**
   * Re-exported helper extracting Fx error type.
   *
   * @example
   * ```ts
   * import { Fx } from "@understudy-build/fx"
   *
   * type Example = Fx.ErrorOf<Fx.Fx<number, string>>
   * ```
   *
   */
  type ErrorOf,
} from "./fx.types.ts"
export {
  /**
   * Re-exported helper extracting Fx requirements type.
   *
   * @example
   * ```ts
   * import { Fx } from "@understudy-build/fx"
   *
   * type Example = Fx.RequirementsOf<Fx.Fx<number, never, { readonly svc: unknown }>>
   * ```
   *
   */
  type RequirementsOf,
} from "./fx.types.ts"
export {
  /**
   * What an Fx generator yields: failures and service requests.
   *
   * @example
   * ```ts
   * import { Fx } from "@understudy-build/fx"
   *
   * type Example = Fx.Yield<unknown, unknown>
   * ```
   *
   */
  type FxYield as Yield,
} from "./fx.types.ts"
export {
  /**
   * The generator signature `Fx.gen` accepts.
   *
   * @example
   * ```ts
   * import { Fx } from "@understudy-build/fx"
   *
   * type Example = Fx.Generator<unknown, unknown, unknown>
   * ```
   *
   */
  type FxGenerator as Generator,
} from "./fx.types.ts"

/* oxlint-disable no-unsafe-type-assertion, no-unsafe-assignment, no-unsafe-call, no-unsafe-member-access, no-unsafe-return, no-unsafe-argument, no-unnecessary-type-assertion -- Fx runtime adapters intentionally traverse erased generator channels and rehydrate typed effects through controlled dynamic boundaries. */

type TryOptions<A, E> = {
  readonly try: () => A
  readonly catch: (cause: unknown) => E
}

const fxTry = <A, E>(options: TryOptions<A, E>): Fx<A, E> =>
  makeFx<A, E>(function* () {
    let value: A
    try {
      value = options.try()
    } catch (cause) {
      return yield* resultErr(options.catch(cause))
    }
    return value
  })

type PromiseOptions<A, E> = {
  readonly try: (signal: AbortSignal) => PromiseLike<A>
  readonly catch: (cause: unknown) => E
}

/**
 * Suspend on a Promise. Owns laziness, the per-execution AbortController and
 * interruption; the callback decides how the settled Promise maps to channels.
 */
const suspendOn = <A, E>(settle: (signal: AbortSignal) => Promise<ResultType<A, E>>): Fx<A, E> =>
  makeFx<A, E>(function* () {
    const controller = new AbortController()
    return yield* interruptibleAsync(
      () => settle(controller.signal),
      () => controller.abort(),
    )
  })

const fxPromise = <A>(evaluate: (signal: AbortSignal) => PromiseLike<A>): Fx<A> =>
  suspendOn(async (signal) => resultOk(await evaluate(signal)))

const fxTryPromise = <A, E>(options: PromiseOptions<A, E>): Fx<A, E> =>
  suspendOn(async (signal) => {
    try {
      return resultOk(await options.try(signal))
    } catch (cause) {
      return resultErr(options.catch(cause))
    }
  })

// ============================================================================
// Fx.retry - Retry failed computations
// ============================================================================

/** Longest delay `setTimeout` honours; longer ones fire at once. */
const maxTimerMs = 2_147_483_647

/** Interruptible timer: aborting it settles the suspension without waiting it out. */
const timer = (ms: number): Fx<void> => {
  let cancel: (() => void) | undefined
  return interruptibleAsync(
    () =>
      new Promise((resolve) => {
        const timer = setTimeout(() => resolve(resultOk(undefined)), ms)
        cancel = () => {
          clearTimeout(timer)
          resolve(resultOk(undefined))
        }
      }),
    () => cancel?.(),
  )
}

/** Wait `ms` through at least one timer, chaining timers past the `setTimeout` limit. */
const delay = (ms: number): Fx<void> =>
  makeFx(function* () {
    let remaining = ms
    do {
      const step = Math.min(remaining, maxTimerMs)
      yield* timer(step)
      remaining -= step
    } while (remaining > 0)
  })

const fxSleep = (duration: DurationInput): Fx<void> =>
  makeFx(function* () {
    const parsed = durationFrom(duration)
    if (parsed._tag === "Err") throw parsed.error
    return yield* delay(parsed.value)
  })

const makeRetryFx = <A, E, R>(fx: Fx<A, E, R>, schedule: RetrySchedule): Fx<A, E, R> =>
  makeFx<A, E, R>(function* () {
    for (let retryAttempt = 1; ; retryAttempt++) {
      const exit = yield* runtimeCaptureExit(fx)
      if (exit._tag !== "Err" || retryAttempt > schedule.retries) return yield* runtimeReplayExit(exit)
      const delayMs = schedule.delayForAttempt(retryAttempt)
      if (delayMs > 0) yield* delay(delayMs)
    }
  })

/**
 * Retry a computation according to the given schedule.
 *
 * Retries only typed failures (Err channel). Defects are not retried.
 */
type RetryResult<F extends Fx<unknown, unknown, unknown>> = Fx<ValueOf<F>, ErrorOf<F>, RequirementsOf<F>>

const fxRetry: {
  <F extends Fx<unknown, unknown, unknown>, S extends RetrySchedule>(fx: F, schedule: S): RetryResult<F>
  <S extends RetrySchedule>(schedule: S): <F extends Fx<unknown, unknown, unknown>>(fx: F) => RetryResult<F>
} = dual(2, <F extends Fx<unknown, unknown, unknown>, S extends RetrySchedule>(fx: F, schedule: S): RetryResult<F> => {
  return makeRetryFx(fx as Fx<unknown, unknown, unknown>, schedule) as RetryResult<F>
})

// ============================================================================
// Fx.gen - Create composable computations
// ============================================================================

// A yielded value is a service tag (contributes R), a failure value that
// implements Fx<never, E> (contributes E), or a plain failure (is E). An Fx
// that can succeed must be delegated with `yield*`; yielded as a value it
// surfaces in the error channel instead of being run.
type FxGenError<Yielded> =
  Yielded extends ServiceTag<unknown, string> ? never : Yielded extends Fx<never, infer E, unknown> ? E : Yielded
type FxGenRequirements<Yielded> = Yielded extends Fx<unknown, unknown, infer R> ? R : never

/**
 * Operation observability options accepted by the `Fx.gen` operation form.
 * Each field may be a value or a function of the generator's parameters.
 *
 * @example
 * ```ts
 * import type { Fx } from "@understudy-build/fx"
 *
 * const options: Fx.OperationOptions<[string]> = {
 *   operation: "document.getById",
 *   kind: "server",
 *   fields: (documentId) => ({ documentId }),
 * }
 * ```
 */
export type OperationOptions<Params extends ReadonlyArray<unknown> = readonly []> = {
  readonly operation: string | ((...params: Params) => string)
  readonly kind?: SpanKind | ((...params: Params) => SpanKind)
  readonly fields?: LogFields | ((...params: Params) => LogFields)
}

/**
 * Trace-only scope accepted by `Fx.gen`: opens a span without an operation
 * lifecycle, timing, or log fields.
 */
type SpanScopeOptions<Params extends ReadonlyArray<unknown> = readonly []> = SpanOptions & {
  readonly name: string
  readonly attributes?: Record<string, unknown> | ((...params: Params) => Record<string, unknown>)
  readonly links?: ReadonlyArray<SpanLink> | ((...params: Params) => ReadonlyArray<SpanLink>)
}

type SpanScopeConfig<Params extends ReadonlyArray<unknown> = readonly []> = {
  readonly span?: string | SpanScopeOptions<Params>
}

const resolveSpanScope = <Params extends ReadonlyArray<unknown>>(
  span: string | SpanScopeOptions<Params>,
  params: Params,
): { readonly name: string; readonly options: SpanOptions } => {
  if (typeof span === "string") {
    return { name: span, options: {} }
  }

  const { name, attributes, links, ...options } = span
  const resolvedAttributes = typeof attributes === "function" ? attributes(...params) : attributes
  const resolvedLinks = typeof links === "function" ? links(...params) : links
  return {
    name,
    options: {
      ...options,
      ...(resolvedAttributes === undefined ? {} : { attributes: resolvedAttributes }),
      ...(resolvedLinks === undefined ? {} : { links: resolvedLinks }),
    },
  }
}

type FxGenScopeOptions<Params extends ReadonlyArray<unknown> = readonly []> =
  | OperationOptions<Params>
  | SpanScopeConfig<Params>
type FxGenScopeConfig<Params extends ReadonlyArray<unknown> = readonly []> = string | FxGenScopeOptions<Params>

type FxGenFn = (...params: never[]) => Generator<unknown, unknown, never>

type FxGenResult<P extends ReadonlyArray<unknown>, Yielded, A> = [P] extends [readonly []]
  ? Fx<A, FxGenError<Yielded>, FxGenRequirements<Yielded>>
  : (...params: P) => Fx<A, FxGenError<Yielded>, FxGenRequirements<Yielded>>

type FxGenReturn<F extends FxGenFn> = F extends (
  ...params: infer P extends ReadonlyArray<unknown>
) => Generator<infer Yielded, infer A, unknown>
  ? FxGenResult<P, Yielded, A>
  : never

type FxGenOperationFactory = <F extends FxGenFn>(generatorFn: F) => FxGenReturn<F>

type FxGenZeroArgOperationFactory = {
  <Yielded, A>(
    generatorFn: () => Generator<Yielded, A, unknown>,
  ): Fx<A, FxGenError<Yielded>, FxGenRequirements<Yielded>>
}

type FxGenParameterizedOperationFactory<Params extends ReadonlyArray<unknown>> = [Params] extends [readonly []]
  ? FxGenZeroArgOperationFactory
  : {
      <Yielded, A>(
        generatorFn: (...params: Params) => Generator<Yielded, A, unknown>,
      ): (...params: Params) => Fx<A, FxGenError<Yielded>, FxGenRequirements<Yielded>>
    }

type ResolvedOperationOptions = {
  readonly operation: string
  readonly kind: SpanKind
  readonly fields: LogFields
}

const isOperationOptions = (value: unknown): value is OperationOptions<ReadonlyArray<unknown>> =>
  typeof value === "object" && value !== null && "operation" in value

const resolveOperationSetting = <Value, Params extends ReadonlyArray<unknown>>(
  setting: Value | ((...params: Params) => Value),
  params: Params,
): Value => (typeof setting === "function" ? (setting as (...params: Params) => Value)(...params) : setting)

const resolveOperationOptions = <Params extends ReadonlyArray<unknown>>(
  config: string | OperationOptions<Params>,
  params: Params,
): ResolvedOperationOptions => {
  if (typeof config === "string") {
    return {
      operation: config,
      kind: "internal",
      fields: {},
    }
  }

  return {
    operation: resolveOperationSetting(config.operation, params),
    kind: config.kind === undefined ? "internal" : resolveOperationSetting(config.kind, params),
    fields: config.fields === undefined ? {} : resolveOperationSetting(config.fields, params),
  }
}

function applyOperationScope<A, E, R>(fx: Fx<A, E, R>, options: ResolvedOperationOptions): Fx<A, E, R> {
  const observed = withOperationLifecycle(fx, options)
  const traced = traceSpan(options.operation, {
    kind: options.kind,
    attributes: options.fields,
  })(observed)
  return logWithTiming(options.operation)(logWithFields(options.fields)(traced))
}

function applyFxGenScope<A, E, R, Params extends ReadonlyArray<unknown>>(
  fx: Fx<A, E, R>,
  scopeConfig: FxGenScopeConfig<Params> | undefined,
  params: Params,
): Fx<A, E, R> {
  if (scopeConfig === undefined) {
    return fx
  }

  if (typeof scopeConfig === "string" || isOperationOptions(scopeConfig)) {
    return applyOperationScope(fx, resolveOperationOptions(scopeConfig, params))
  }

  const traceScopeConfig = scopeConfig as SpanScopeConfig<Params>
  const span = traceScopeConfig.span
  if (span === undefined) {
    return fx
  }

  const resolved = resolveSpanScope(span, params)
  return traceSpan(resolved.name, resolved.options)(fx)
}

/**
 * Check whether a function declares any parameters, including default and rest
 * parameters that `Function.prototype.length` excludes.
 */
const hasDeclaredParameters = (fn: (...args: never[]) => unknown): boolean => {
  if (fn.length > 0) return true

  const source = Function.prototype.toString.call(fn)
  let index = 0
  const skipIgnored = (): void => {
    while (index < source.length) {
      const char = source[index]!
      if (/\s/.test(char)) {
        index += 1
        continue
      }
      if (char === "/" && source[index + 1] === "/") {
        index += 2
        while (index < source.length && source[index] !== "\n" && source[index] !== "\r") {
          index += 1
        }
        continue
      }
      if (char === "/" && source[index + 1] === "*") {
        index += 2
        while (index < source.length && !(source[index] === "*" && source[index + 1] === "/")) {
          index += 1
        }
        index += 2
        continue
      }
      break
    }
  }

  while (index < source.length) {
    skipIgnored()
    if (source[index] === "(") {
      index += 1
      break
    }
    index += 1
  }

  skipIgnored()
  return index < source.length && source[index] !== ")"
}

/**
 * Create an operation-scoped generator factory.
 *
 * The returned factory accepts the same zero-argument and parameterized
 * ordinary generator functions as `Fx.gen(generator)`. The generated
 * effect runs with a trace span, log fields, and timing installed around the
 * generator body.
 *
 * @example
 * ```ts
 * import { Fx, Log } from "@understudy-build/fx"
 *
 * const program = Fx.gen("document.normalize")(function* () {
 *   yield* Log.info("document.normalize.start")
 *   return "ok"
 * })
 * ```
 */
function fxGen(operation: string): FxGenOperationFactory
function fxGen(options: OperationOptions): FxGenOperationFactory
function fxGen<Params extends ReadonlyArray<unknown>>(
  options: OperationOptions<Params>,
): FxGenParameterizedOperationFactory<Params>

/**
 * Create a composable computation from an ordinary generator function.
 * A generator with parameters returns a factory function that produces an Fx.
 * Asynchronous work is yielded as Fx values created by Promise adapters.
 *
 * @template P - The generator parameter tuple (empty for a direct Fx)
 * @template Yielded - The type of values yielded by the generator
 * @template A - The success value type
 * @param generatorFn - A function that returns an ordinary generator
 * @returns Fx for zero-parameter generators, or a factory function returning Fx
 *
 * @example
 * ```ts
 * import { Fx, Provide, Service } from "@understudy-build/fx"
 *
 * const Port = Service.tag<number>()("Port")
 * const readPort = Fx.gen(function* () {
 *   return yield* Port
 * })
 * const exit = Fx.runSync(Provide.service(Port, 3000)(readPort))
 * // => { _tag: "Ok", value: 3000 }
 * ```
 */
function fxGen<F extends FxGenFn>(generatorFn: F): FxGenReturn<F>
function fxGen<F extends FxGenFn>(operation: string, generatorFn: F): FxGenReturn<F>
function fxGen<F extends FxGenFn>(options: FxGenScopeOptions, generatorFn: F): FxGenReturn<F>
function fxGen<P extends ReadonlyArray<unknown>, Yielded, A>(
  options: FxGenScopeOptions<P>,
  generatorFn: (...params: P) => Generator<Yielded, A, unknown>,
): FxGenResult<P, Yielded, A>
/**
 * Implementation of Fx.gen. Parameterized generators return a factory.
 */
// oxlint-disable-next-line no-explicit-any
function fxGen(...args: any[]): any {
  const scopeConfig = typeof args[0] === "function" ? undefined : (args[0] as FxGenScopeConfig<ReadonlyArray<unknown>>)

  if (scopeConfig !== undefined && args.length === 1) {
    return (generatorFn: (...params: never[]) => unknown) =>
      (fxGen as (...args: unknown[]) => unknown)(scopeConfig, generatorFn)
  }

  // oxlint-disable-next-line no-explicit-any
  const generatorFn = (scopeConfig === undefined ? args[0] : args[1]) as (...args: any[]) => any

  if (typeof generatorFn !== "function") {
    throw new TypeError("Fx.gen requires a generator function.")
  }

  const make = (params: ReadonlyArray<unknown>) => {
    const fx = makeFx<unknown, unknown, unknown>(function* () {
      const gen = generatorFn(...params)
      if (gen === null || typeof gen !== "object" || !(Symbol.iterator in gen)) {
        throw new TypeError("Fx.gen requires an ordinary generator function.")
      }
      return yield* gen
    })
    return applyFxGenScope(fx, scopeConfig, params)
  }

  return hasDeclaredParameters(generatorFn) ? (...params: unknown[]) => make(params) : make([])
}

// ============================================================================
// Fx.ok / Fx.err - Convenience aliases
// ============================================================================

/**
 * Convenience alias for Result.ok.
 * Creates a successful Result that can be yielded in an Fx computation.
 *
 * @param value - The success value
 * @returns Result<T, never>
 *
 * @example
 * ```ts
 * const workflow = Fx.gen(function* () {
 *   const value = yield* Fx.ok(42)
 *   return value * 2
 * })
 * ```
 */
const fxOk = resultOk

/**
 * Convenience alias for Result.err.
 * Creates an error Result that can be yielded in an Fx computation.
 *
 * @param error - The error value
 * @returns Result<never, E>
 *
 * @example
 * ```ts
 * const workflow = Fx.gen(function* () {
 *   const config = yield* Config
 *
 *   if (!config.dbUrl) {
 *     return yield* Fx.err(new ValidationError({ field: "dbUrl" }))
 *   }
 *
 *   return config.dbUrl
 * })
 * ```
 */
const fxErr = resultErr

// ============================================================================
// Exports
// ============================================================================

/**
 * Build typed computations from generator functions.
 *
 * @example
 * ```ts
 * import { Fx } from "@understudy-build/fx"
 *
 * const program = Fx.gen(function* () {
 *   const value = yield* Fx.ok(2)
 *   return value + 1
 * })
 * const exit = Fx.runSync(program)
 * // => { _tag: "Ok", value: 3 }
 * ```
 */
export const gen = fxGen

/**
 * Execute an existing Fx synchronously and produce its Exit. Reaching
 * asynchronous work produces an AsyncBoundaryError defect.
 *
 * @example
 * ```ts
 * import { Fx } from "@understudy-build/fx"
 *
 * const exit = Fx.runSync(Fx.gen(function* () {
 *   return 1
 * }))
 * // => { _tag: "Ok", value: 1 }
 * ```
 */
export const runSync = runtimeRunSync

/**
 * Execute any Fx and resolve its complete Exit. Aborting `signal` interrupts
 * the run and resolves an `Interrupted` exit after finalizers complete.
 *
 * @example
 * ```ts
 * const exit = await Fx.runPromise(Fx.promise(() => Promise.resolve(1)))
 * // => { _tag: "Ok", value: 1 }
 *
 * const controller = new AbortController()
 * const pending = Fx.runPromise(Fx.sleep("1 minute"), { signal: controller.signal })
 * controller.abort()
 * // => resolves { _tag: "Interrupted", fiberId }
 * ```
 */
export const runPromise = runtimeRunPromise

/**
 * Run a synchronous function each time the Fx runs. A throw is a defect; use
 * `Fx.try` to map it to a typed error instead.
 *
 * @example
 * ```ts
 * const now = Fx.sync(() => Date.now())
 * // => Fx<number>
 * ```
 */
export const sync = fxSync

const void_ = fxVoid

export {
  /**
   * An Fx that succeeds with no value, for branches and finalizers with nothing to do.
   *
   * @example
   * ```ts
   * const release = (db: Db) => (db.pooled ? Fx.void : Fx.promise(() => db.end()))
   * // => (db: Db) => Fx<void>
   * ```
   */
  void_ as void,
}

/**
 * Wait for a duration without blocking the thread. Interrupting the fiber
 * cancels the timer. An invalid duration is a defect.
 *
 * @example
 * ```ts
 * const program = Fx.gen(function* () {
 *   yield* Fx.sleep("200 millis")
 *   return "done"
 * })
 * // => Fx<string>
 * ```
 */
export const sleep = fxSleep

/**
 * Lift a lazy PromiseLike computation. Rejections are defects.
 *
 * @example
 * ```ts
 * const program = Fx.promise(() => Promise.resolve(1))
 * // => Fx<number>
 * ```
 */
export const promise = fxPromise

/**
 * Lift a lazy PromiseLike computation and map rejection into the typed error channel.
 *
 * @example
 * ```ts
 * const program = Fx.tryPromise({
 *   try: () => Promise.resolve(1),
 *   catch: () => "request-failed" as const,
 * })
 * // => Fx<number, "request-failed">
 * ```
 */
export const tryPromise = fxTryPromise

/**
 * Run a finalizer exactly once with the protected computation's complete `Exit`.
 *
 * @example
 * ```ts
 * const effect = Fx.ensuring(
 *   Fx.gen(function* () { return 1 }),
 *   (exit) => Fx.gen(function* () { console.log(exit._tag) }),
 * )
 * // => Fx<number>
 * ```
 */
export const ensuring = fxEnsuring

/**
 * Acquire a resource, use it, and release it with the use's `Exit`. Release
 * runs only when acquisition succeeded, whether use succeeds, fails, defects,
 * or is interrupted. Acquisition is uninterruptible, so an acquired resource is
 * always released.
 *
 * @example
 * ```ts
 * const rows = Fx.acquireUseRelease(connect, {
 *   use: (db) => Fx.promise(() => db.query("select 1")),
 *   release: (db) => Fx.promise(() => db.end()),
 * })
 * // => Fx<Rows, ConnectError, never>
 * ```
 */
export const acquireUseRelease = fxAcquireUseRelease

/**
 * Acquire a resource and release it when the current scope closes. The
 * result requires `Scope`. `Layer.fx` provides it, so the resource lives as
 * long as the graph run that built the layer (`Provide.layers` or `Runtime.open`).
 * Acquisition and registration are uninterruptible.
 *
 * @example
 * ```ts
 * const DbLive = Layer.fx(
 *   Db,
 *   Fx.acquireRelease(connect, (db) => Fx.promise(() => db.end())),
 * )
 * // => a Db layer that closes its connection with its graph run
 * ```
 */
export const acquireRelease = fxAcquireRelease

/**
 * Start an Fx on a new root fiber and return its handle immediately.
 *
 * @example
 * ```ts
 * const fiber = Fx.runFork(Fx.gen(function* () {
 *   yield* Fx.yieldNow()
 *   return 1
 * }))
 * const exit = await fiber.await()
 * // => { _tag: "Ok", value: 1 }
 * ```
 */
export const runFork = runtimeRunFork

/**
 * Fork a child fiber owned by the current fiber.
 *
 * When the parent exits, the runtime interrupts any unfinished owned children
 * before completing the parent. Use `forkDetached` only when another lifecycle
 * owner will explicitly await or interrupt the detached fiber.
 *
 * @example
 * ```ts
 * const child = yield* Fx.fork(Fx.gen(function* () {
 *   yield* Fx.yieldNow()
 *   return 1
 * }))
 * // => Fiber.Fiber<number, never>
 * ```
 */
export const fork = <A, E, R>(fx: Fx<A, E, R>): Fx<RuntimeFiber<A, E>, never, R> => forkFiber(fx, false)

/**
 * Fork a detached fiber that snapshots the current runtime state.
 *
 * Detached fibers are not interrupted when the parent exits. The caller must
 * provide another lifecycle owner for awaiting, interruption, and cleanup.
 *
 * @example
 * ```ts
 * const fiber = yield* Fx.forkDetached(Fx.gen(function* () {
 *   yield* Fx.yieldNow()
 *   return 1
 * }))
 * // => Fiber.Fiber<number, never>
 * ```
 */
export const forkDetached = <A, E, R>(fx: Fx<A, E, R>): Fx<RuntimeFiber<A, E>, never, R> => forkFiber(fx, true)

/**
 * Cooperatively yield to the runtime and observe pending interruption.
 *
 * If the current fiber has a pending interruption request, this boundary
 * completes it with an `Interrupted` exit. Interruptible asynchronous runtime
 * operations also observe pending interruption without an explicit yield.
 *
 * @example
 * ```ts
 * yield* Fx.yieldNow()
 * // => Fx<void>
 * ```
 */
export const yieldNow: () => Fx<void> = runtimeYieldNow

/**
 * Capture the complete outcome of an effect as a successful `Exit` value.
 *
 * The effect runs in the current fiber and runtime context. Typed failures,
 * defects, and interruptions are represented in the returned value.
 *
 * @example
 * ```ts
 * const observed = Fx.exit(Fx.gen(function* () {
 *   return yield* Fx.err("boom" as const)
 * }))
 * // => Fx<Exit<never, "boom">>
 * ```
 */
export const exit = runtimeCaptureExit

/**
 * Replay a captured `Exit`, preserving its success, typed failure, defect, or
 * interruption payload.
 *
 * @example
 * ```ts
 * const replayed = Fx.fromExit(Exit.err("boom" as const))
 * // => Fx<never, "boom">
 * ```
 */
export const fromExit = runtimeReplayExit

/**
 * Retry failed computations according to a schedule.
 *
 * @example
 * ```ts
 * import { Fx } from "@understudy-build/fx"
 *
 * import { Schedule } from "@understudy-build/fx"
 *
 * const retried = Fx.retry(
 *   Fx.gen(function* () {
 *     return yield* Fx.err("boom")
 *   }),
 *   Schedule.retries(2),
 * )
 * const exit = Fx.runSync(retried)
 * // => { _tag: "Err", error: "boom" }
 * ```
 */
export const retry = fxRetry

/**
 * Run an effectful function for each item and collect the results in input
 * order. The first failure interrupts the remaining work.
 *
 * @example
 * ```ts
 * import { Fx } from "@understudy-build/fx"
 *
 * const fx = Fx.forEach([1, 2, 3], (n) => Fx.sync(() => n * 2), { concurrency: 2 })
 * // => Fx<Array<number>>
 * ```
 */
export const forEach = fxForEach

/**
 * Run an effectful function for each item for its effects only, without
 * keeping results. The first failure interrupts the remaining work.
 *
 * @example
 * ```ts
 * import { Fx, Log } from "@understudy-build/fx"
 *
 * const fx = Fx.forEachDiscard(["a", "b"], (id) => Log.info("visit", { id }))
 * // => Fx<void>
 * ```
 */
export const forEachDiscard = fxForEachDiscard

/**
 * Every effect given to `Fx.firstSuccess` failed with `Err`; `errors` preserves
 * input order.
 */
export const AllFailedError = fxAllFailedError
export type AllFailedError<E = unknown> = fxAllFailedError<E>

/**
 * Settle with the first effect to finish, success or failure, and interrupt
 * the rest.
 */
export const race = fxRace

/**
 * Settle with the first effect to succeed and interrupt the rest. If every
 * effect fails with `Err`, fail with `Fx.AllFailedError` in input order.
 */
export const firstSuccess = fxFirstSuccess

/**
 * Alias for `Result.ok` in `Fx` namespace.
 *
 * @example
 * ```ts
 * import { Fx } from "@understudy-build/fx"
 *
 * const value = Fx.ok(42)
 * // => { _tag: "Ok", value: 42 }
 * ```
 */
export const ok = fxOk

/**
 * Alias for `Result.err` in `Fx` namespace.
 *
 * @example
 * ```ts
 * import { Fx } from "@understudy-build/fx"
 *
 * const value = Fx.err("boom")
 * // => { _tag: "Err", error: "boom" }
 * ```
 */
export const err = fxErr

const try_ = fxTry

export {
  /**
   * Run a synchronous function each time the Fx runs and map a throw to a
   * typed error with `catch`. Use `Fx.sync` when a throw is a defect.
   *
   * @example
   * ```ts
   * import { Fx } from "@understudy-build/fx"
   *
   * const config = Fx.try({
   *   try: () => JSON.parse(raw) as unknown,
   *   catch: () => "invalid-json" as const,
   * })
   * // => Fx<unknown, "invalid-json">
   * ```
   *
   */
  try_ as try,
}

/* oxlint-enable no-unsafe-type-assertion, no-unsafe-assignment, no-unsafe-call, no-unsafe-member-access, no-unsafe-return, no-unsafe-argument, no-unnecessary-type-assertion */
