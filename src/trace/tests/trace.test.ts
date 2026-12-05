import { describe, expect, it } from "vitest"

import { Exit } from "../../exit/index.ts"
import { Fiber } from "../../fiber/index.ts"
import { pipe } from "../../functions/index.ts"
import { Fx } from "../../fx/index.ts"
import { Provide } from "../../provide/index.ts"
import { Trace } from "../index.ts"

const traced = <A, E>(tracer: Trace.Memory, program: Fx.Fx<A, E>) =>
  Fx.runSync(Provide.layers(Trace.layer(tracer))(program))

describe("Trace", () => {
  it("records attributes set on the current span and ends it with the effect's exit", () => {
    const tracer = Trace.memory()

    const exit = traced(
      tracer,
      Trace.span(
        "users.create",
        Fx.gen(function* () {
          yield* Trace.set({ "user.id": "user-1" })
          return "ok"
        }),
      ),
    )

    expect(exit).toEqual({ _tag: "Ok", value: "ok" })
    expect(tracer.spans).toEqual([
      expect.objectContaining({
        name: "users.create",
        kind: "internal",
        parent: undefined,
        attributes: { "user.id": "user-1" },
        exit: { _tag: "Ok", value: "ok" },
      }),
    ])
  })

  it("opens the same span through the pipe-friendly form", () => {
    const tracer = Trace.memory()

    const exit = traced(
      tracer,
      pipe(Fx.ok("ok"), Trace.span("users.create", { kind: "server", attributes: { tenant: "acme" } })),
    )

    expect(exit).toEqual({ _tag: "Ok", value: "ok" })
    expect(tracer.spans).toEqual([
      expect.objectContaining({ name: "users.create", kind: "server", attributes: { tenant: "acme" } }),
    ])
  })

  it("exposes the current span and its context", () => {
    const tracer = Trace.memory()

    const exit = traced(
      tracer,
      Trace.span(
        "request",
        Fx.gen(function* () {
          const span = yield* Trace.current()
          const context = yield* Trace.spanContext()
          return { name: span?.name, context }
        }),
      ),
    )

    expect(exit).toEqual({ _tag: "Ok", value: { name: "request", context: tracer.spans[0]?.context } })
  })

  it("reads no current span outside any span", () => {
    expect(Fx.runSync(Trace.current())).toEqual({ _tag: "Ok", value: undefined })
  })

  it("records events on Fx.gen spans", () => {
    const tracer = Trace.memory()

    const exit = traced(
      tracer,
      Fx.gen("signup", function* () {
        yield* Trace.event("request.started", { step: 1 })
        return 1
      }),
    )

    expect(exit).toEqual({ _tag: "Ok", value: 1 })
    expect(tracer.spans[0]?.events).toEqual([{ name: "request.started", attributes: { step: 1 } }])
  })

  it("gives spans trace ids without a tracer", () => {
    const exit = Fx.runSync(
      Trace.span(
        "outer",
        Fx.gen(function* () {
          yield* Trace.set({ ignored: true })
          const outer = yield* Trace.spanContext()
          const inner = yield* Trace.span("inner", Trace.spanContext())
          return { outer, inner }
        }),
      ),
    )

    if (exit._tag !== "Ok") throw new Error("Program failed", { cause: exit })
    const { outer, inner } = exit.value
    expect(outer?.traceId).toMatch(/^[0-9a-f]{32}$/u)
    expect(inner?.traceId).toBe(outer?.traceId)
    expect(inner?.spanId).not.toBe(outer?.spanId)
  })

  it("ends spans on typed failure", () => {
    const tracer = Trace.memory()

    const exit = traced(tracer, Trace.span("failing", Fx.err("boom" as const)))

    expect(exit).toEqual({ _tag: "Err", error: "boom" })
    expect(tracer.spans[0]?.exit).toEqual({ _tag: "Err", error: "boom" })
  })

  it("parents to the current span, an explicit context, or none", () => {
    const tracer = Trace.memory()
    const remote: Trace.SpanContext = { traceId: "remote-trace", spanId: "remote-span" }

    traced(
      tracer,
      Trace.span(
        "parent",
        Fx.gen(function* () {
          yield* Trace.span("child", Fx.ok(undefined))
          yield* Trace.span("remote", { parent: remote })(Fx.ok(undefined))
          yield* Trace.span("detached", { parent: "none" })(Fx.ok(undefined))
        }),
      ),
    )

    const [parent, child, continued, detached] = tracer.spans
    expect(child?.parent).toEqual(parent?.context)
    expect(child?.context.traceId).toBe(parent?.context.traceId)
    expect(continued?.parent).toEqual(remote)
    expect(continued?.context.traceId).toBe("remote-trace")
    expect(detached?.parent).toBeUndefined()
    expect(detached?.context.traceId).not.toBe(parent?.context.traceId)
  })

  it("separates current-span attributes from inherited descendant attributes", () => {
    const tracer = Trace.memory()

    const exit = traced(
      tracer,
      Trace.withAttributes({ inherited: "outer", precedence: "outer" })(
        Trace.span("parent", { attributes: { precedence: "explicit" } })(
          Fx.gen(function* () {
            yield* Trace.set({ current: true, precedence: "current" })
            yield* Trace.span("child", Fx.ok(undefined))
          }),
        ),
      ),
    )

    expect(exit._tag).toBe("Ok")
    expect(tracer.spans.map(({ name, attributes }) => ({ name, attributes }))).toEqual([
      { name: "parent", attributes: { inherited: "outer", precedence: "current", current: true } },
      { name: "child", attributes: { inherited: "outer", precedence: "outer" } },
    ])
  })

  it("restores inherited span attributes after every exit", () => {
    const tracer = Trace.memory()
    const exits: ReadonlyArray<Exit.Exit<void, string>> = [
      Exit.ok(undefined),
      Exit.err("boom"),
      Exit.defect("broken"),
      Exit.interrupted(23),
    ]

    const program = Trace.withAttributes({ scope: "outer" })(
      Fx.gen(function* () {
        for (const exit of exits) {
          yield* Fx.exit(
            Trace.withAttributes({ scope: "inner", exit: exit._tag })(
              Trace.span(`inner.${exit._tag}`, Fx.fromExit(exit)),
            ),
          )
          yield* Trace.span(`after.${exit._tag}`, Fx.ok(undefined))
        }
      }),
    )

    expect(traced(tracer, program)._tag).toBe("Ok")
    expect(tracer.spans.map(({ name, attributes, exit }) => ({ name, attributes, exit: exit?._tag }))).toEqual(
      exits.flatMap((exit) => [
        { name: `inner.${exit._tag}`, attributes: { scope: "inner", exit: exit._tag }, exit: exit._tag },
        { name: `after.${exit._tag}`, attributes: { scope: "outer" }, exit: "Ok" },
      ]),
    )
  })

  it("ignores writes to a span after it ends", () => {
    const tracer = Trace.memory()

    const exit = traced(
      tracer,
      Fx.gen(function* () {
        const span = yield* Trace.span("short", Trace.current())
        if (span === undefined) throw new Error("Expected the short span")
        span.attribute("late", true)
        span.event("late")
        span.end(Exit.err("late"))
      }),
    )

    expect(exit._tag).toBe("Ok")
    expect(tracer.spans[0]).toMatchObject({ attributes: {}, events: [], exit: { _tag: "Ok" } })
  })

  it("parents a forked fiber's spans under the current span without giving it the parent's span", async () => {
    const tracer = Trace.memory()
    const program = Trace.withAttributes({ tenant: "alpha" })(
      Trace.span(
        "parent",
        Fx.gen(function* () {
          const child = yield* Fx.fork(
            Fx.gen(function* () {
              yield* Trace.set({ writtenByChild: true })
              yield* Trace.event("child.event")
              yield* Trace.span("child", Fx.ok(undefined))
              return yield* Trace.current()
            }),
          )
          return yield* Fiber.join(child)
        }),
      ),
    )

    const exit = await Fx.runPromise(Provide.layers(Trace.layer(tracer))(program))

    expect(exit).toEqual(Exit.ok(undefined))
    const [parent, child] = tracer.spans
    expect(parent).toMatchObject({ name: "parent", attributes: { tenant: "alpha" }, events: [], exit: { _tag: "Ok" } })
    expect(child).toMatchObject({ name: "child", parent: parent?.context, attributes: { tenant: "alpha" } })
  })
})
