/**
 * Runtime-local logging helpers for `Fx` programs.
 *
 * Log fields are execution state, not a service requirement. Install logger
 * backends with `Log.layer`, add fields with `Log.annotate` or `Log.withFields`,
 * and emit business events with `Log.info` and its siblings. Installed
 * loggers also receive operation lifecycle events from
 * `Fx.gen({ operation })`.
 *
 * @example
 * ```ts
 * import { Fx, Log, Provide } from "@understudy-build/fx"
 *
 * const events: Log.Event[] = []
 * const program = Provide.layers(Log.layer({ log: (event) => events.push(event) }))(
 *   Log.withFields({ requestId: "req_1" })(
 *     Fx.gen(function* () {
 *       yield* Log.info("request received")
 *       return "ok"
 *     }),
 *   ),
 * )
 *
 * const exit = Fx.runSync(program)
 * // => { _tag: "Ok", value: "ok" }
 * ```
 *
 * @module
 */
import * as Context from "../context/context.ts"
import { makeFx } from "../fx/fx.make.ts"
import { getRuntimeState, updateRuntimeState, withRuntimeState } from "../fx/fx.runtime.ts"
import type { Fx } from "../fx/fx.types.ts"
import { makePrimitiveLayer } from "../layer/layer.internal.ts"
import type { Layer } from "../layer/layer.types.ts"
import type { Span } from "../trace/trace.ts"
import { operationLogObserver } from "./log.internal.ts"

/* oxlint-disable no-unsafe-type-assertion -- Log reads typed values out of internal runtime state slots. */

/**
 * Supported log event levels.
 *
 * @example
 * ```ts
 * import type { Log } from "@understudy-build/fx"
 *
 * const level: Log.Level = "info"
 * ```
 */
export type Level = "debug" | "info" | "warn" | "error"

/**
 * Structured fields attached to log events.
 *
 * @example
 * ```ts
 * import type { Log } from "@understudy-build/fx"
 *
 * const fields: Log.Fields = { requestId: "req_1" }
 * ```
 */
export type Fields = Record<string, unknown>

/**
 * Concrete event delivered to installed logger backends.
 *
 * Events include merged fields, active timings, trace correlation
 * when a current span exists, and the current fiber id.
 * Operation completion events with an `Interrupted` exit include
 * `operation.interrupted_fiber_id`, identifying the fiber that was cancelled.
 *
 * @example
 * ```ts
 * import type { Log } from "@understudy-build/fx"
 *
 * const logger: Log.Logger = {
 *   log: (event) => {
 *     console.log(event.level, event.message, event.fields)
 *   },
 * }
 * ```
 */
export type Event = {
  readonly timestamp: Date
  readonly level: Level
  readonly message: string
  readonly fields: Fields
  readonly timings: ReadonlyArray<{
    readonly label: string
    readonly elapsedMs: number
  }>
  readonly trace:
    | {
        readonly traceId: string
        readonly spanId: string
        readonly spanName: string
      }
    | undefined
  readonly fiberId: number | undefined
}

/**
 * Logger backend installed through `Log.layer`.
 *
 * @example
 * ```ts
 * import type { Log } from "@understudy-build/fx"
 *
 * const events: Log.Event[] = []
 * const logger: Log.Logger = { log: (event) => events.push(event) }
 * ```
 */
export type Logger = {
  readonly log: (event: Event) => void
}

/**
 * Options for the built-in `Log.text` and `Log.json` backends.
 *
 * `level` is the lowest level written. It defaults to `"info"`, which skips
 * `fx.operation.started` and other debug events.
 *
 * @example
 * ```ts
 * import { Log } from "@understudy-build/fx"
 *
 * const options: Log.Options = { level: "debug" }
 * ```
 */
export type Options = {
  readonly level?: Level
}

const ranks: Record<Level, number> = { debug: 0, info: 1, warn: 2, error: 3 }

const threshold = (options: Options | undefined, write: (event: Event) => void): Logger => {
  const minimum = ranks[options?.level ?? "info"]
  return {
    log: (event) => {
      if (ranks[event.level] >= minimum) write(event)
    },
  }
}

const isLogger = (value: unknown): value is Logger =>
  typeof value === "object" && value !== null && "log" in value && typeof value.log === "function"

const isSpan = (value: unknown): value is Span =>
  typeof value === "object" && value !== null && "context" in value && "event" in value

const runtimeLoggers = (loggers: ReadonlyArray<unknown>): ReadonlyArray<Logger> => loggers.filter(isLogger)

const runtimeTrace = (span: unknown): Event["trace"] => {
  if (!isSpan(span)) {
    return undefined
  }

  return {
    traceId: span.context.traceId,
    spanId: span.context.spanId,
    spanName: span.name,
  }
}

/**
 * Emit one log event at the given level.
 *
 * The event is delivered to every logger installed in the current runtime state.
 * Logger failures are swallowed so logging cannot fail the user program.
 *
 * @example
 * ```ts
 * import { Fx, Log, Provide } from "@understudy-build/fx"
 *
 * const program = Provide.layers(Log.layer(Log.text()))(
 *   Fx.gen(function* () {
 *     yield* Log.emit("info", "request received", { route: "/orders" })
 *     return "ok"
 *   }),
 * )
 *
 * const exit = Fx.runSync(program)
 * // => { _tag: "Ok", value: "ok" }
 * ```
 */
export const emit = (level: Level, message: string, fields?: Fields): Fx<void> =>
  makeFx(function* () {
    const state = yield* getRuntimeState()
    const now = Date.now()
    const event: Event = {
      timestamp: new Date(now),
      level,
      message,
      fields: {
        ...state.logFields,
        ...fields,
      },
      timings: state.timings.map((timing) => ({
        label: timing.label,
        elapsedMs: now - timing.startedAt,
      })),
      trace: runtimeTrace(state.currentSpan),
      fiberId: state.fiberId,
    }

    if (isSpan(state.currentSpan)) {
      state.currentSpan.event(`log.${level}`, {
        message,
        ...event.fields,
      })
    }

    for (const logger of runtimeLoggers(state.loggers)) {
      try {
        logger.log(event)
      } catch {
        // Logging is best-effort and must not affect the user program.
      }
    }
  })

/**
 * Emit a debug-level log event through the current runtime log context.
 *
 * @example
 * ```ts
 * import { Fx, Log } from "@understudy-build/fx"
 *
 * const program = Fx.gen(function* () {
 *   yield* Log.debug("cache lookup", { key: "user:1" })
 * })
 * ```
 */
export const debug = (message: string, fields?: Fields): Fx<void> => emit("debug", message, fields)

/**
 * Emit an info-level log event through the current runtime log context.
 *
 * @example
 * ```ts
 * import { Fx, Log } from "@understudy-build/fx"
 *
 * const program = Fx.gen(function* () {
 *   yield* Log.info("request received", { route: "/orders" })
 * })
 * ```
 */
export const info = (message: string, fields?: Fields): Fx<void> => emit("info", message, fields)

/**
 * Emit a warn-level log event through the current runtime log context.
 *
 * @example
 * ```ts
 * import { Fx, Log } from "@understudy-build/fx"
 *
 * const program = Fx.gen(function* () {
 *   yield* Log.warn("retry scheduled", { attempt: 2 })
 * })
 * ```
 */
export const warn = (message: string, fields?: Fields): Fx<void> => emit("warn", message, fields)

/**
 * Emit an error-level log event through the current runtime log context.
 *
 * @example
 * ```ts
 * import { Fx, Log } from "@understudy-build/fx"
 *
 * const program = Fx.gen(function* () {
 *   yield* Log.error("request failed", { status: 500 })
 * })
 * ```
 */
export const error = (message: string, fields?: Fields): Fx<void> => emit("error", message, fields)

/**
 * Add fields to subsequent log events in the current scope.
 *
 * Later annotations override earlier keys. Explicit event fields and nested
 * operation fields override inherited fields. Leaving an enclosing
 * runtime scope, such as `Log.withFields`, restores its prior fields on every
 * exit. Child fibers inherit a snapshot when forked; their annotations do not
 * change the parent's fields.
 *
 * Annotate during request-layer construction to include actor or tenant fields
 * on handler operation events. Lifecycle events snapshot fields at operation
 * start, so annotations inside an operation only affect subsequent explicit
 * logs and newly started operations.
 *
 * @example
 * ```ts
 * import { Fx, Log } from "@understudy-build/fx"
 *
 * const program = Log.withFields({ requestId: "req_1" })(
 *   Fx.gen(function* () {
 *     yield* Log.annotate({ userId: "user_1" })
 *     yield* Log.info("authenticated")
 *     // fields: { requestId: "req_1", userId: "user_1" }
 *   }),
 * )
 * ```
 */
export const annotate = (fields: Fields): Fx<void> =>
  updateRuntimeState((state) => ({
    ...state,
    logFields: { ...state.logFields, ...fields },
  }))

/**
 * Run an effect with additional log fields.
 *
 * @example
 * ```ts
 * import { Fx, Log } from "@understudy-build/fx"
 *
 * const program = Log.withFields({ service: "checkout" })(
 *   Fx.gen(function* () {
 *     yield* Log.emit("info", "started")
 *     return "ok"
 *   }),
 * )
 * ```
 */
type WithFields = {
  <A, E, R>(fx: Fx<A, E, R>): Fx<A, E, R>
}

export const withFields = (fields: Fields): WithFields =>
  ((fx: Fx<unknown, unknown, unknown>) =>
    withRuntimeState(fx, (state) => ({
      ...state,
      logFields: {
        ...state.logFields,
        ...fields,
      },
    }))) as WithFields

/**
 * Run an effect with an active timing label.
 *
 * Timings decorate log events with elapsed time. Use `Trace.span` when you
 * need a real tracing span.
 *
 * @example
 * ```ts
 * import { Fx, Log } from "@understudy-build/fx"
 *
 * const program = Log.withTiming("load-user")(
 *   Fx.gen(function* () {
 *     yield* Log.emit("info", "loaded user")
 *     return "user_1"
 *   }),
 * )
 * ```
 */
type WithTiming = {
  <A, E, R>(fx: Fx<A, E, R>): Fx<A, E, R>
}

export const withTiming = (label: string): WithTiming =>
  ((fx: Fx<unknown, unknown, unknown>) =>
    withRuntimeState(fx, (state) => ({
      ...state,
      timings: [
        ...state.timings,
        {
          label,
          startedAt: Date.now(),
        },
      ],
    }))) as WithTiming

/**
 * Create a logger backend that writes the message and fields through the
 * `console` method matching each event's level.
 *
 * Writes `info` and above unless `level` says otherwise.
 *
 * @example
 * ```ts
 * import { Fx, Log, Provide } from "@understudy-build/fx"
 *
 * const program = Provide.layers(Log.layer(Log.text({ level: "debug" })))(
 *   Fx.gen(function* () {
 *     yield* Log.debug("cache miss", { key: "user:1" })
 *   }),
 * )
 * ```
 */
export const text = (options?: Options): Logger =>
  threshold(options, (event) => {
    console[event.level](event.message, event.fields)
  })

/**
 * Create a logger backend that writes each event as one JSON line through
 * `console.log`.
 *
 * Writes `info` and above unless `level` says otherwise.
 *
 * @example
 * ```ts
 * import { Fx, Log, Provide } from "@understudy-build/fx"
 *
 * const program = Provide.layers(Log.layer(Log.json()))(
 *   Fx.gen(function* () {
 *     yield* Log.info("hello")
 *   }),
 * )
 * ```
 */
export const json = (options?: Options): Logger =>
  threshold(options, (event) => {
    console.log(JSON.stringify(event))
  })

/**
 * Install one or more logger backends in the current Fx runtime.
 *
 * Installed loggers receive explicit log events and the standard lifecycle
 * events emitted by operation-scoped `Fx.gen` workflows.
 *
 * @example
 * ```ts
 * import { Fx, Log, Provide } from "@understudy-build/fx"
 *
 * const events: Log.Event[] = []
 * const program = Provide.layers(Log.layer({ log: (event) => events.push(event) }))(
 *   Fx.gen(function* () {
 *     yield* Log.emit("info", "stored")
 *     return events.length
 *   }),
 * )
 *
 * const exit = Fx.runSync(program)
 * // => { _tag: "Ok", value: 1 }
 * ```
 */
export const layer = (loggers: Logger | ReadonlyArray<Logger>): Layer<never> =>
  makePrimitiveLayer({
    label: "Log.layer",
    outputs: [],
    build: (): Fx<Context.Context> =>
      makeFx(function* () {
        const installed: ReadonlyArray<Logger> = Array.isArray(loggers) ? loggers : [loggers]
        yield* updateRuntimeState((state) => ({
          ...state,
          loggers: [...state.loggers, ...installed],
          operationObservers: [...state.operationObservers, ...installed.map(operationLogObserver)],
        }))
        return Context.empty()
      }),
  })

/* oxlint-enable no-unsafe-type-assertion */
