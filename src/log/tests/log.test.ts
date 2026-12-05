import { afterEach, describe, expect, it, vi } from "vitest"

import { Exit } from "../../exit/index.ts"
import { Fiber } from "../../fiber/index.ts"
import { Fx } from "../../fx/index.ts"
import { Layer } from "../../layer/index.ts"
import { Provide } from "../../provide/index.ts"
import { Log } from "../index.ts"

afterEach(() => {
  vi.restoreAllMocks()
})

describe("Log", () => {
  it("emits logs through installed loggers", () => {
    const events: Log.Event[] = []
    const logger = Log.layer({
      log: (event) => events.push(event),
    })

    const program = Log.info("hello", { value: 1 })

    const exit = Fx.runSync(Provide.layers(logger)(program))

    expect(exit).toEqual({
      _tag: "Ok",
      value: undefined,
    })
    expect(events).toHaveLength(1)
    expect(events[0]).toMatchObject({
      level: "info",
      message: "hello",
      fields: { value: 1 },
    })
  })

  it("lets explicit event fields override inherited scopes", () => {
    const events: Log.Event[] = []
    const logger = Log.layer({
      log: (event) => events.push(event),
    })

    const program = Log.withTiming("signup")(
      Log.withFields({ precedence: "scope", inherited: true })(
        Fx.gen(function* () {
          yield* Log.info("explicit", { precedence: "event", event: true })
          yield* Log.info("direct")
        }),
      ),
    )

    const exit = Fx.runSync(Provide.layers(logger)(program))

    expect(exit._tag).toBe("Ok")
    expect(events[0]?.fields).toEqual({
      precedence: "event",
      inherited: true,
      event: true,
    })
    expect(events[0]?.timings[0]?.label).toBe("signup")
    expect(events[1]?.fields).toEqual({ precedence: "scope", inherited: true })
    expect(events[1]?.timings[0]?.label).toBe("signup")
  })

  it("restores inherited fields and log spans after every exit", () => {
    const events: Log.Event[] = []
    const logger = Log.layer({
      log: (event) => events.push(event),
    })
    const exits: ReadonlyArray<Exit.Exit<void, string>> = [
      Exit.ok(undefined),
      Exit.err("boom"),
      Exit.defect("broken"),
      Exit.interrupted(31),
    ]

    const program = Log.withTiming("outer")(
      Log.withFields({ scope: "outer" })(
        Fx.gen(function* () {
          for (const exit of exits) {
            yield* Fx.exit(
              Log.withTiming(`inner.${exit._tag}`)(
                Log.withFields({ scope: "inner", exit: exit._tag })(
                  Fx.gen(function* () {
                    yield* Log.annotate({ scope: "annotated", userId: "user_1" })
                    yield* Log.info(`inside.${exit._tag}`)
                    return yield* Fx.fromExit(exit)
                  }),
                ),
              ),
            )
            yield* Log.info(`after.${exit._tag}`)
          }
        }),
      ),
    )

    expect(Fx.runSync(Provide.layers(logger)(program))._tag).toBe("Ok")

    for (const exit of exits) {
      const inside = events.find((event) => event.message === `inside.${exit._tag}`)
      const after = events.find((event) => event.message === `after.${exit._tag}`)
      expect(inside?.fields).toEqual({ scope: "annotated", exit: exit._tag, userId: "user_1" })
      expect(inside?.timings.map((timing) => timing.label)).toEqual(["outer", `inner.${exit._tag}`])
      expect(after?.fields).toEqual({ scope: "outer" })
      expect(after?.timings.map((timing) => timing.label)).toEqual(["outer"])
    }
  })

  it("merges annotations from now on and restores the enclosing fields", () => {
    const events: Log.Event[] = []
    const logger = Log.layer({ log: (event) => events.push(event) })
    const program = Fx.gen(function* () {
      yield* Log.annotate({ tenantId: "tenant_1", userId: "outer" })
      yield* Log.withFields({ requestId: "req_1" })(
        Fx.gen(function* () {
          yield* Log.info("before")
          yield* Log.annotate({ userId: "first", role: "reader" })
          yield* Log.annotate({ userId: "second" })
          yield* Log.info("annotated")
          yield* Log.info("explicit", { userId: "event" })
          yield* Log.info("after overrides")
        }),
      )
      yield* Log.info("outside")
    })

    expect(Fx.runSync(Provide.layers(logger)(program))._tag).toBe("Ok")
    expect(events.map(({ message, fields }) => ({ message, fields }))).toEqual([
      { message: "before", fields: { tenantId: "tenant_1", userId: "outer", requestId: "req_1" } },
      ...[
        ["annotated", "second"],
        ["explicit", "event"],
        ["after overrides", "second"],
      ].map(([message, userId]) => ({
        message,
        fields: { tenantId: "tenant_1", requestId: "req_1", userId, role: "reader" },
      })),
      { message: "outside", fields: { tenantId: "tenant_1", userId: "outer" } },
    ])
    expect(Fx.runSync(Provide.layers(logger)(Log.info("fresh execution")))._tag).toBe("Ok")
    expect(events.at(-1)?.fields).toEqual({})
  })

  it("includes annotations on operation start and completion with explicit fields taking precedence", () => {
    const events: Log.Event[] = []
    const logger = Log.layer({ log: (event) => events.push(event) })
    const operation = Fx.gen({
      operation: "document.getById",
      fields: { documentId: "doc_1", source: "operation" },
    })(function* () {
      yield* Log.info("document loaded")
    })
    const program = Fx.gen(function* () {
      yield* Log.annotate({ userId: "user_1", source: "request" })
      yield* operation
      yield* Log.info("after operation")
    })

    expect(Fx.runSync(Provide.layers(logger)(program))._tag).toBe("Ok")
    expect(events.map((event) => event.message)).toEqual([
      "fx.operation.started",
      "document loaded",
      "fx.operation.completed",
      "after operation",
    ])
    for (const event of events.slice(0, 3)) {
      expect(event.fields).toMatchObject({ userId: "user_1", documentId: "doc_1", source: "operation" })
    }
    expect(events.at(-1)?.fields).toEqual({ userId: "user_1", source: "request" })
  })

  it("snapshots annotations for child fibers without merging later changes back", async () => {
    const events: Log.Event[] = []
    const logger = Log.layer({ log: (event) => events.push(event) })
    const release = Promise.withResolvers<void>()
    const program = Fx.gen(function* () {
      yield* Log.annotate({ userId: "inherited" })
      const child = yield* Fx.fork(
        Fx.gen(function* () {
          yield* Fx.promise(() => release.promise)
          yield* Log.info("child inherited")
          yield* Log.annotate({ userId: "child" })
          yield* Log.info("child annotated")
        }),
      )
      yield* Log.annotate({ userId: "parent" })
      release.resolve()
      yield* Fiber.join(child)
      yield* Log.info("parent")
    })

    expect((await Fx.runPromise(Provide.layers(logger)(program)))._tag).toBe("Ok")
    expect(events.map(({ message, fields }) => ({ message, fields }))).toEqual([
      { message: "child inherited", fields: { userId: "inherited" } },
      { message: "child annotated", fields: { userId: "child" } },
      { message: "parent", fields: { userId: "parent" } },
    ])
  })

  it("composes logger layers", () => {
    const first: Log.Event[] = []
    const second: Log.Event[] = []
    const layer = Layer.merge(
      Log.layer({ log: (event) => first.push(event) }),
      Log.layer({ log: (event) => second.push(event) }),
    )

    const exit = Fx.runSync(Provide.layers(layer)(Log.warn("careful")))

    expect(exit._tag).toBe("Ok")
    expect(first).toHaveLength(1)
    expect(second).toHaveLength(1)
  })

  it.each([
    ["text", Log.text],
    ["json", Log.json],
  ] as const)("writes info and above through %s unless the level is lowered", (_name, backend) => {
    const written: string[] = []
    for (const method of ["debug", "info", "warn", "error", "log"] as const) {
      vi.spyOn(console, method).mockImplementation((line: unknown) => {
        const text = String(line)
        written.push(text.startsWith("{") ? (JSON.parse(text) as { readonly message: string }).message : text)
      })
    }
    const program = Fx.gen("load")(function* () {
      yield* Log.debug("cache miss")
      yield* Log.info("loaded")
      yield* Log.warn("slow")
      yield* Log.error("failed")
    })

    expect(Fx.runSync(Provide.layers(Log.layer(backend()))(program))._tag).toBe("Ok")
    expect(written).toEqual(["loaded", "slow", "failed", "fx.operation.completed"])

    written.length = 0
    expect(Fx.runSync(Provide.layers(Log.layer(backend({ level: "debug" })))(program))._tag).toBe("Ok")
    expect(written).toEqual([
      "fx.operation.started",
      "cache miss",
      "loaded",
      "slow",
      "failed",
      "fx.operation.completed",
    ])

    written.length = 0
    expect(Fx.runSync(Provide.layers(Log.layer(backend({ level: "error" })))(program))._tag).toBe("Ok")
    expect(written).toEqual(["failed"])
  })

  it("writes text events through the console method for their level", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})

    expect(Fx.runSync(Provide.layers(Log.layer(Log.text()))(Log.warn("slow", { ms: 900 })))._tag).toBe("Ok")

    expect(warn).toHaveBeenCalledExactlyOnceWith("slow", { ms: 900 })
  })
})
