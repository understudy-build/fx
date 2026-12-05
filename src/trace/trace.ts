/**
 * Runtime-local tracing helpers for `Fx` programs.
 *
 * Trace state is execution state, not a service requirement. Use `Trace.span`
 * to create spans, `Trace.set` to set attributes on the current span,
 * `Trace.withAttributes` to scope attributes inherited by descendant spans,
 * and `Trace.layer` to install a tracer backend. Without a tracer, spans still
 * carry trace and span ids for log correlation but record nothing.
 *
 * @example
 * ```ts
 * import { Fx, Trace } from "@understudy-build/fx"
 *
 * const program = Trace.span(
 *   "checkout",
 *   Fx.gen(function* () {
 *     yield* Trace.set({ "order.id": "ord_1" })
 *     yield* Trace.event("charged")
 *     return "ok"
 *   }),
 * )
 *
 * const exit = Fx.runSync(program)
 * // => { _tag: "Ok", value: "ok" }
 * ```
 *
 * @module
 */
import * as Context from "../context/context.ts"
import type { Exit } from "../exit/exit.ts"
import { isFx, makeFx } from "../fx/fx.make.ts"
import { getRuntimeState, setRuntimeTracer, updateRuntimeState, withRuntimeState } from "../fx/fx.runtime.ts"
import type { RuntimeState } from "../fx/fx.runtime.ts"
import type { Fx } from "../fx/fx.types.ts"
import { makePrimitiveLayer } from "../layer/layer.internal.ts"
import type { Layer } from "../layer/layer.types.ts"

/* oxlint-disable no-unsafe-type-assertion -- Trace bridges internal runtime state slots to public typed tracing APIs. */

/**
 * Span kind used when creating spans.
 *
 * @example
 * ```ts
 * import type { Trace } from "@understudy-build/fx"
 *
 * const kind: Trace.SpanKind = "server"
 * ```
 */
export type SpanKind = "internal" | "client" | "server" | "producer" | "consumer"

/**
 * Serializable trace identity.
 *
 * @example
 * ```ts
 * import type { Trace } from "@understudy-build/fx"
 *
 * const context: Trace.SpanContext = {
 *   traceId: "trace-1",
 *   spanId: "span-1",
 * }
 * ```
 */
export type SpanContext = {
  readonly traceId: string
  readonly spanId: string
  readonly traceFlags?: number
  readonly traceState?: string
}

/**
 * Link to another span context.
 *
 * @example
 * ```ts
 * import type { Trace } from "@understudy-build/fx"
 *
 * const link: Trace.Link = {
 *   context: { traceId: "trace-1", spanId: "span-1" },
 *   attributes: { relation: "caused-by" },
 * }
 * ```
 */
export type Link = {
  readonly context: SpanContext
  readonly attributes?: Record<string, unknown>
}

/**
 * Active tracing span interface.
 *
 * @example
 * ```ts
 * import type { Trace } from "@understudy-build/fx"
 *
 * const span: Trace.Span = {
 *   name: "checkout",
 *   kind: "internal",
 *   context: { traceId: "trace-1", spanId: "span-1" },
 *   attribute: () => undefined,
 *   event: () => undefined,
 *   end: () => undefined,
 * }
 * ```
 */
export type Span = {
  readonly name: string
  readonly context: SpanContext
  readonly kind: SpanKind
  attribute(key: string, value: unknown): void
  event(name: string, attributes?: Record<string, unknown>): void
  end(exit: Exit<unknown, unknown>): void
}

/**
 * Backend interface used by `Trace.layer`.
 *
 * @example
 * ```ts
 * import type { Trace } from "@understudy-build/fx"
 *
 * const spans: Trace.Span[] = []
 * const tracer: Trace.Tracer = {
 *   startSpan: (options) => {
 *     const span: Trace.Span = {
 *       name: options.name,
 *       kind: options.kind,
 *       context: { traceId: "trace-1", spanId: "span-1" },
 *       attribute: () => undefined,
 *       event: () => undefined,
 *       end: () => undefined,
 *     }
 *     spans.push(span)
 *     return span
 *   },
 * }
 * ```
 */
export type Tracer = {
  readonly startSpan: (options: {
    readonly name: string
    /** Absent for a span that starts a new trace. */
    readonly parent?: Span | SpanContext
    readonly kind: SpanKind
    readonly attributes: Record<string, unknown>
    readonly links: ReadonlyArray<Link>
  }) => Span
}

/**
 * Options used when creating a span.
 *
 * `parent` defaults to the current span. Pass a span or a remote
 * `SpanContext` to continue that trace, or `"none"` to start a new trace.
 *
 * @example
 * ```ts
 * import type { Trace } from "@understudy-build/fx"
 *
 * const options: Trace.SpanOptions = {
 *   kind: "server",
 *   parent: { traceId: "trace-1", spanId: "remote-1" },
 *   attributes: { route: "/orders" },
 * }
 * ```
 */
export type SpanOptions = {
  readonly parent?: Span | SpanContext | "none"
  readonly kind?: SpanKind
  readonly attributes?: Record<string, unknown>
  readonly links?: ReadonlyArray<Link>
}

/**
 * A span recorded by `Trace.memory`. `exit` stays undefined until the span ends.
 *
 * @example
 * ```ts
 * import type { Trace } from "@understudy-build/fx"
 *
 * const failed = (span: Trace.Recorded) => span.exit?._tag === "Err"
 * ```
 */
export type Recorded = {
  readonly name: string
  readonly kind: SpanKind
  readonly context: SpanContext
  readonly parent: SpanContext | undefined
  readonly attributes: Readonly<Record<string, unknown>>
  readonly events: ReadonlyArray<{ readonly name: string; readonly attributes?: Record<string, unknown> }>
  readonly links: ReadonlyArray<Link>
  readonly exit: Exit<unknown, unknown> | undefined
}

/**
 * Tracer returned by `Trace.memory`, with every started span in start order.
 *
 * @example
 * ```ts
 * import { Trace } from "@understudy-build/fx"
 *
 * const tracer: Trace.Memory = Trace.memory()
 * const names = tracer.spans.map((span) => span.name)
 * ```
 */
export type Memory = Tracer & { readonly spans: ReadonlyArray<Recorded> }

let nextSpanId = 0

const randomHex = (bytes: number): string => {
  const values = crypto.getRandomValues(new Uint8Array(bytes))
  return [...values].map((value) => value.toString(16).padStart(2, "0")).join("")
}

const spanContextOf = (span: Span | SpanContext): SpanContext => ("context" in span ? span.context : span)

const newSpanContext = (parent: Span | SpanContext | undefined): SpanContext => ({
  traceId: parent === undefined ? randomHex(16) : spanContextOf(parent).traceId,
  spanId: `${++nextSpanId}`.padStart(16, "0"),
})

/** Used without `Trace.layer`: spans carry ids for log correlation and record nothing. */
const ids: Tracer = {
  startSpan: ({ name, kind, parent }) => ({
    name,
    kind,
    context: newSpanContext(parent),
    attribute: () => undefined,
    event: () => undefined,
    end: () => undefined,
  }),
}

/**
 * Create a tracer that keeps every span in memory, for tests and local inspection.
 *
 * Attributes and events written after a span ends are ignored.
 *
 * @example
 * ```ts
 * import { Fx, Provide, Trace } from "@understudy-build/fx"
 *
 * const tracer = Trace.memory()
 * const program = Provide.layers(Trace.layer(tracer))(
 *   Trace.span("checkout", Fx.gen(function* () {
 *     yield* Trace.set({ "order.id": "ord_1" })
 *   })),
 * )
 *
 * Fx.runSync(program)
 * // => tracer.spans[0].attributes: { "order.id": "ord_1" }
 * ```
 */
export const memory = (): Memory => {
  const spans: Recorded[] = []
  return {
    spans,
    startSpan: ({ name, kind, parent, attributes, links }) => {
      const events: Array<Recorded["events"][number]> = []
      const recorded: { -readonly [K in keyof Recorded]: Recorded[K] } & { attributes: Record<string, unknown> } = {
        name,
        kind,
        context: newSpanContext(parent),
        parent: parent === undefined ? undefined : spanContextOf(parent),
        attributes: { ...attributes },
        events,
        links,
        exit: undefined,
      }
      spans.push(recorded)
      return {
        name,
        kind,
        context: recorded.context,
        attribute(key, value) {
          if (recorded.exit === undefined) recorded.attributes[key] = value
        },
        event(name, attributes) {
          if (recorded.exit === undefined) events.push(attributes === undefined ? { name } : { name, attributes })
        },
        end(exit) {
          recorded.exit ??= exit
        },
      }
    },
  }
}

const isTracer = (value: unknown): value is Tracer =>
  typeof value === "object" && value !== null && "startSpan" in value && typeof value.startSpan === "function"

const isSpan = (value: unknown): value is Span =>
  typeof value === "object" && value !== null && "context" in value && "attribute" in value && "event" in value

const currentTracer = (stateTracer: unknown): Tracer => (isTracer(stateTracer) ? stateTracer : ids)

const makeSpan = (state: RuntimeState, name: string, options?: SpanOptions): Span => {
  const tracer = currentTracer(state.tracer)
  const parent =
    options?.parent === "none"
      ? undefined
      : (options?.parent ?? (isSpan(state.currentSpan) ? state.currentSpan : undefined))
  const startOptions: Parameters<Tracer["startSpan"]>[0] = {
    name,
    kind: options?.kind ?? "internal",
    attributes: {
      ...state.spanAttributes,
      ...options?.attributes,
    },
    links: [...(state.spanLinks as ReadonlyArray<Link>), ...(options?.links ?? [])],
    ...(parent === undefined ? {} : { parent }),
  }
  return tracer.startSpan(startOptions)
}

/**
 * Run an effect inside a tracing span.
 *
 * The span becomes the current local span while the effect runs. The span is
 * ended with the effect's final `Exit`. Pass options through the curried form:
 * `Trace.span("load-user", { kind: "server" })(fx)`.
 *
 * @example
 * ```ts
 * import { Fx, Trace } from "@understudy-build/fx"
 *
 * const program = Trace.span(
 *   "load-user",
 *   Fx.gen(function* () {
 *     yield* Trace.set({ "user.id": "user_1" })
 *     return "user_1"
 *   }),
 * )
 *
 * const exit = Fx.runSync(program)
 * // => { _tag: "Ok", value: "user_1" }
 * ```
 */
export function span<A, E, R>(name: string, fx: Fx<A, E, R>): Fx<A, E, R>
export function span(name: string, options?: SpanOptions): <A, E, R>(fx: Fx<A, E, R>) => Fx<A, E, R>
export function span<A, E, R>(
  name: string,
  fxOrOptions?: Fx<A, E, R> | SpanOptions,
): Fx<A, E, R> | (<A2, E2, R2>(fx: Fx<A2, E2, R2>) => Fx<A2, E2, R2>) {
  if (isFx(fxOrOptions)) {
    return openSpan(name, fxOrOptions)
  }
  const options = fxOrOptions
  return (fx) => openSpan(name, fx, options)
}

function openSpan<A, E, R>(name: string, fx: Fx<A, E, R>, options?: SpanOptions): Fx<A, E, R> {
  return withRuntimeState(
    fx,
    (state) => {
      const opened = makeSpan(state, name, options)
      return {
        ...state,
        currentSpan: opened,
        currentLocalSpan: opened,
        spanLinks: [],
      }
    },
    {
      onExit: (exit, state) => {
        if (isSpan(state.currentLocalSpan)) {
          state.currentLocalSpan.end(exit)
        }
      },
    },
  )
}

/**
 * Set attributes on the current local span only.
 *
 * If no local span exists, this is a no-op. Use `Trace.withAttributes` for
 * attributes inherited by descendant spans, and `Log.annotate` for log fields.
 *
 * @example
 * ```ts
 * import { Fx, Trace } from "@understudy-build/fx"
 *
 * const program = Trace.span(
 *   "checkout",
 *   Fx.gen(function* () {
 *     yield* Trace.set({ orderId: "ord_1" })
 *     return "ok"
 *   }),
 * )
 * ```
 */
export const set = (attributes: Record<string, unknown>): Fx<void> =>
  updateRuntimeState((state) => {
    if (isSpan(state.currentLocalSpan)) {
      for (const [key, value] of Object.entries(attributes)) {
        state.currentLocalSpan.attribute(key, value)
      }
    }

    return state
  })

/**
 * Run an effect with attributes inherited by every span opened inside it.
 * Explicit attributes supplied to `Trace.span` take precedence.
 *
 * @example
 * ```ts
 * const program = Trace.withAttributes({ tenant: "alpha" })(
 *   Trace.span("load-user", Fx.gen(function* () {
 *     return "user_1"
 *   })),
 * )
 * // => descendant spans start with tenant="alpha"
 * ```
 */
type WithAttributes = {
  <A, E, R>(fx: Fx<A, E, R>): Fx<A, E, R>
}

export const withAttributes = (attributes: Record<string, unknown>): WithAttributes =>
  ((fx: Fx<unknown, unknown, unknown>) =>
    withRuntimeState(fx, (state) => ({
      ...state,
      spanAttributes: {
        ...state.spanAttributes,
        ...attributes,
      },
    }))) as WithAttributes

/**
 * Add an event to the current local span.
 *
 * If no local span exists, this is a no-op.
 *
 * @example
 * ```ts
 * import { Fx, Trace } from "@understudy-build/fx"
 *
 * const program = Trace.span(
 *   "checkout",
 *   Fx.gen(function* () {
 *     yield* Trace.event("charged", { amountCents: 4600 })
 *     return "ok"
 *   }),
 * )
 * ```
 */
export const event = (name: string, attributes?: Record<string, unknown>): Fx<void> =>
  updateRuntimeState((state) => {
    if (isSpan(state.currentLocalSpan)) {
      state.currentLocalSpan.event(name, attributes)
    }
    return state
  })

/**
 * Read the current local span, or `undefined` outside any span.
 *
 * @example
 * ```ts
 * import { Fx, Trace } from "@understudy-build/fx"
 *
 * const program = Trace.span(
 *   "checkout",
 *   Fx.gen(function* () {
 *     const span = yield* Trace.current()
 *     return span?.name
 *   }),
 * )
 *
 * const exit = Fx.runSync(program)
 * // => { _tag: "Ok", value: "checkout" }
 * ```
 */
export const current = (): Fx<Span | undefined> =>
  makeFx<Span | undefined>(function* () {
    const state = yield* getRuntimeState()
    return isSpan(state.currentLocalSpan) ? state.currentLocalSpan : undefined
  })

/**
 * Read the current propagated span context, if any.
 *
 * @example
 * ```ts
 * import { Fx, Trace } from "@understudy-build/fx"
 *
 * const program = Trace.span(
 *   "checkout",
 *   Fx.gen(function* () {
 *     return yield* Trace.spanContext()
 *   }),
 * )
 *
 * const exit = Fx.runSync(program)
 * // => { _tag: "Ok", value: { traceId: "...", spanId: "..." } }
 * ```
 */
export const spanContext = (): Fx<SpanContext | undefined> =>
  makeFx(function* () {
    const state = yield* getRuntimeState()
    return isSpan(state.currentSpan) ? state.currentSpan.context : undefined
  })

/**
 * Install a tracer backend in the current Fx runtime.
 *
 * Implement `Tracer` to export spans, or use `Trace.memory` in tests.
 *
 * @example
 * ```ts
 * import { Fx, Provide, Trace } from "@understudy-build/fx"
 *
 * const tracer = Trace.memory()
 * const program = Provide.layers(Trace.layer(tracer))(
 *   Trace.span("checkout", Fx.gen(function* () {
 *     return "ok"
 *   })),
 * )
 *
 * const exit = Fx.runSync(program)
 * // => { _tag: "Ok", value: "ok" }; tracer.spans[0].name === "checkout"
 * ```
 */
export const layer = (tracer: Tracer): Layer<never> =>
  makePrimitiveLayer({
    label: "Trace.layer",
    outputs: [],
    build: (): Fx<Context.Context> =>
      makeFx(function* () {
        yield* updateRuntimeState(setRuntimeTracer(tracer))
        return Context.empty()
      }),
  })

/* oxlint-enable no-unsafe-type-assertion */
