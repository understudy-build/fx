import { describe, expect, it, vi } from "vitest"

import { getRuntimeState } from "../../fx/fx.runtime.ts"
import { Duration, Fx, Layer, Log, Provide, Result, Runtime, Scope, Service, Trace } from "../../index.ts"

const Pool = Service.tag<{ readonly id: number }>()("Pool")
const Actor = Service.tag<string>()("Actor")

function resource(events: string[]) {
  return Layer.fx(
    Pool,
    Fx.gen(function* () {
      const scope = yield* Scope.Tag
      events.push("acquire")
      yield* scope.addFinalizer(() =>
        Fx.gen(function* () {
          yield* Fx.ok(undefined)
          events.push("release")
        }),
      )
      return { id: events.length }
    }),
  )
}

describe("Runtime", () => {
  it("builds once per runtime, retains logging, and isolates concurrent actors and fields", async () => {
    const events: string[] = []
    const logs: Log.Event[] = []
    const opened = await Runtime.open(
      Layer.merge(
        resource(events),
        Log.layer({
          log: (event) => {
            logs.push(event)
          },
        }),
      ),
    )
    expect(opened._tag).toBe("Ok")
    if (opened._tag !== "Ok") return
    const runtime = opened.value
    const gate = Promise.withResolvers<void>()
    const workflow = Fx.gen(function* () {
      const pool = yield* Pool
      const actor = yield* Actor
      yield* Fx.promise(() => gate.promise)
      yield* Log.info(actor)
      return { pool, actor }
    })
    const alice = runtime.runPromise(Provide.service(Actor, "alice")(Log.withFields({ actor: "alice" })(workflow)))
    const bob = runtime.runPromise(Provide.service(Actor, "bob")(workflow))
    gate.resolve()
    const [a, b] = await Promise.all([alice, bob])
    expect(a).toEqual({ _tag: "Ok", value: { pool: { id: 1 }, actor: "alice" } })
    expect(b).toEqual({ _tag: "Ok", value: { pool: { id: 1 }, actor: "bob" } })
    expect(logs.map((event) => [event.message, event.fields])).toEqual([
      ["alice", { actor: "alice" }],
      ["bob", {}],
    ])
    const state = await runtime.runPromise(getRuntimeState())
    if (state._tag !== "Ok") throw new Error(`expected Ok, got ${state._tag}`)
    expect(state.value.resolveMissing).toBeUndefined()
    const another = await Runtime.open(resource(events))
    if (another._tag === "Ok") await another.value.close()
    await runtime.close()
    expect(events).toEqual(["acquire", "acquire", "release", "release"])
    expect(logs.filter((event) => event.level === "error")).toEqual([])
  })

  it("releases partial startup acquisitions before returning the typed error", async () => {
    const events: string[] = []
    expect(await Runtime.open(Layer.merge(resource(events), Layer.err("offline")))).toEqual({
      _tag: "Err",
      error: "offline",
    })
    expect(events).toEqual(["acquire", "release"])
  })

  it("admits throughout the grace period and waits for slow execution cleanup before releasing the pool", async () => {
    vi.useFakeTimers()
    try {
      const events: string[] = []
      const opened = await Runtime.open(resource(events))
      if (opened._tag !== "Ok") throw opened
      const runtime = opened.value
      const started = Promise.withResolvers<void>()
      const cleaning = Promise.withResolvers<void>()
      const release = Promise.withResolvers<void>()
      const pending = runtime.runFork(
        Fx.ensuring(() =>
          Fx.promise(async () => {
            cleaning.resolve()
            await release.promise
            events.push("request released")
          }),
        )(
          Fx.promise(() => {
            started.resolve()
            return new Promise<never>(() => {})
          }),
        ),
      )
      await started.promise
      const close = runtime.close({ drain: 100 })
      expect(runtime.close({ drain: 0 })).toBe(close)
      expect(await runtime.runPromise(Fx.ok(1))).toEqual({ _tag: "Ok", value: 1 })
      await vi.advanceTimersByTimeAsync(99)
      expect(events).toEqual(["acquire"])
      await vi.advanceTimersByTimeAsync(1)
      await cleaning.promise
      let evaluated = false
      const refused = await runtime.runPromise(
        Fx.gen(function* () {
          yield* Fx.ok(undefined)
          evaluated = true
        }),
      )
      expect(refused._tag).toBe("Interrupted")
      expect(evaluated).toBe(false)
      expect(events).toEqual(["acquire"])
      release.resolve()
      await close
      expect((await pending.await())._tag).toBe("Interrupted")
      expect(events).toEqual(["acquire", "request released", "release"])
    } finally {
      vi.useRealTimers()
    }
  })

  it("rejects invalid drain without closing, and never evaluates a pre-aborted run", async () => {
    const opened = await Runtime.open(Layer.merge())
    if (opened._tag !== "Ok") throw opened
    const runtime = opened.value
    await expect(runtime.close({ drain: -1 })).rejects.toBeInstanceOf(Duration.InvalidError)
    const effect = vi.fn<() => void>()
    expect(
      (
        await runtime.runPromise(
          Fx.gen(function* () {
            yield* Fx.ok(undefined)
            effect()
          }),
          { signal: AbortSignal.abort() },
        )
      )._tag,
    ).toBe("Interrupted")
    expect(effect).not.toHaveBeenCalled()
    expect(await runtime.runPromise(Result.ok(1))).toEqual({ _tag: "Ok", value: 1 })
    await runtime.close()
  })

  it("retains shared tracing while resetting every execution's span and operation state", async () => {
    const tracer = Trace.memory()
    const startSpan = vi.spyOn(tracer, "startSpan")
    const opened = await Runtime.open(Trace.layer(tracer))
    if (opened._tag !== "Ok") throw opened
    await opened.value.runPromise(Trace.span("request", Fx.ok(null)))
    expect(startSpan).toHaveBeenCalledOnce()
    const next = await opened.value.runPromise(getRuntimeState())
    if (next._tag !== "Ok") throw next
    expect(next.value.trace.current).toBeUndefined()
    expect(next.value.operation.frames).toEqual([])
    expect(next.value.log.timings).toEqual([])
    expect(next.value.interruptionMask).toBe(0)
    await opened.value.close()
  })

  it("joins layer-owned children on failed startup before releasing their resource", async () => {
    const events: string[] = []
    const started = Promise.withResolvers<void>()
    const child = Fx.ensuring(
      Fx.promise(() => {
        started.resolve()
        return new Promise<never>(() => {})
      }),
      () =>
        Fx.gen(function* () {
          yield* Fx.ok(undefined)
          events.push("child released")
        }),
    )
    const layer = Layer.fx(
      Pool,
      Fx.gen(function* () {
        const scope = yield* Scope.Tag
        yield* scope.addFinalizer(() =>
          Fx.gen(function* () {
            yield* Fx.ok(undefined)
            events.push("pool released")
          }),
        )
        yield* Fx.fork(child)
        yield* Fx.promise(() => started.promise)
        return { id: 1 }
      }),
    )
    expect(await Runtime.open(Layer.merge(layer, Layer.err("offline")))).toEqual({ _tag: "Err", error: "offline" })
    expect(events).toEqual(["child released", "pool released"])
  })

  it("attempts every finalizer and reports cleanup defects even if another logger throws", async () => {
    const events: string[] = []
    const logs: Log.Event[] = []
    const layer = Layer.fx(
      Pool,
      Fx.gen(function* () {
        const scope = yield* Scope.Tag
        yield* scope.addFinalizer(() =>
          Fx.gen(function* () {
            yield* Fx.ok(undefined)
            events.push("released")
          }),
        )
        yield* scope.addFinalizer(() =>
          Fx.gen(function* () {
            yield* Fx.ok(undefined)
            throw new Error("cleanup")
          }),
        )
        return { id: 1 }
      }),
    )
    const opened = await Runtime.open(
      Layer.merge(
        layer,
        Log.layer({
          log: () => {
            throw new Error("logger")
          },
        }),
        Log.layer({
          log: (event) => {
            logs.push(event)
          },
        }),
      ),
    )
    if (opened._tag !== "Ok") throw opened
    await opened.value.close()
    expect(events).toEqual(["released"])
    expect(logs.some((event) => event.message === "Runtime cleanup failed")).toBe(true)
  })

  it("reports a directly owned child's cleanup defect before close resolves", async () => {
    const logs: Log.Event[] = []
    const started = Promise.withResolvers<void>()
    const opened = await Runtime.open(
      Log.layer({
        log: (event) => {
          logs.push(event)
        },
      }),
    )
    if (opened._tag !== "Ok") throw opened
    const child = Fx.ensuring(
      Fx.promise(() => {
        started.resolve()
        return new Promise<never>(() => {})
      }),
      () =>
        Fx.gen(function* () {
          yield* Fx.ok(undefined)
          throw new Error("child cleanup")
        }),
    )
    const root = opened.value.runFork(
      Fx.gen(function* () {
        yield* Fx.fork(child)
        return yield* Fx.promise(() => new Promise<never>(() => {}))
      }),
    )
    await started.promise
    await opened.value.close()
    expect((await root.await())._tag).toBe("Defect")
    expect(logs.some((event) => event.message === "Runtime cleanup failed")).toBe(true)
  })
})
