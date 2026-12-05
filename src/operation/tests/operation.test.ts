import { describe, expect, expectTypeOf, it } from "vitest"

import { Exit } from "../../exit/index.ts"
import { Fiber, Fx, Layer, Log, Provide, Trace } from "../../index.ts"
import * as Operation from "../operation.ts"

describe("Operation", () => {
  it("observes every operation exit exactly once without changing it", () => {
    const exits: ReadonlyArray<Exit.Exit<number, string>> = [
      Exit.ok(1),
      Exit.err("boom"),
      Exit.defect("broken"),
      Exit.interrupted(17),
    ]

    for (const expectedExit of exits) {
      const events: Operation.Event[] = []
      const program = Fx.gen({
        operation: "document.load",
        kind: "server",
        fields: { documentId: "doc_1" },
      })(function* () {
        return yield* Fx.fromExit(expectedExit)
      })

      expectTypeOf(program).toEqualTypeOf<Fx.Fx<number, string>>()

      const exit = Fx.runSync(
        Provide.layers(Operation.observerLayer({ observe: (event) => events.push(event) }))(program),
      )

      expect(exit).toEqual(expectedExit)
      expect(events.map((event) => event._tag)).toEqual(["Started", "Completed"])
      expect(events[0]).toMatchObject({
        _tag: "Started",
        operation: "document.load",
        kind: "server",
        fields: { documentId: "doc_1" },
      })
      expect(events[1]).toMatchObject({
        _tag: "Completed",
        operation: "document.load",
        kind: "server",
        fields: { documentId: "doc_1" },
        exit: expectedExit,
      })
      const completed = events[1]
      if (completed?._tag !== "Completed") throw new Error(`expected Completed, got ${completed?._tag}`)
      expect(completed.durationMs).toBeGreaterThanOrEqual(0)
    }
  })

  it("keeps observer defects outside the workflow outcome", () => {
    const events: Operation.Event[] = []
    // oxlint-disable-next-line require-yield -- The observer boundary is the behavior under test.
    const program = Fx.gen("safe.operation")(function* () {
      return 42
    })

    const exit = Fx.runSync(
      Provide.layers(
        Operation.observerLayer([
          {
            observe: () => {
              throw new Error("observer failed")
            },
          },
          { observe: (event) => events.push(event) },
        ]),
      )(program),
    )

    expect(exit).toEqual(Exit.ok(42))
    expect(events.map((event) => event._tag)).toEqual(["Started", "Completed"])
  })

  it("keeps nested operation lifecycles distinct", () => {
    const events: Operation.Event[] = []
    // oxlint-disable-next-line require-yield -- The nested lifecycle boundary is the behavior under test.
    const child = Fx.gen("child.operation")(function* () {
      return "child"
    })
    const parent = Fx.gen("parent.operation")(function* () {
      return yield* child
    })

    expect(
      Fx.runSync(Provide.layers(Operation.observerLayer({ observe: (event) => events.push(event) }))(parent)),
    ).toEqual(Exit.ok("child"))
    expect(events.map((event) => `${event.operation}.${event._tag}`)).toEqual([
      "parent.operation.Started",
      "child.operation.Started",
      "child.operation.Completed",
      "parent.operation.Completed",
    ])
  })

  it("reports an operation in a forked fiber to the parent's observers once", async () => {
    const events: Operation.Event[] = []
    const observers = Operation.observerLayer({
      observe: (event) => {
        events.push(event)
      },
    })
    // oxlint-disable-next-line require-yield -- The forked lifecycle boundary is the behavior under test.
    const child = Fx.gen("child.operation")(function* () {
      return "child"
    })
    const parent = Fx.gen("parent.operation")(function* () {
      return yield* Fiber.join(yield* Fx.fork(child))
    })

    expect(await Fx.runPromise(Provide.layers(observers)(parent))).toEqual(Exit.ok("child"))
    expect(events).toMatchObject([
      { _tag: "Started", operation: "parent.operation" },
      { _tag: "Started", operation: "child.operation" },
      { _tag: "Completed", operation: "child.operation" },
      { _tag: "Completed", operation: "parent.operation" },
    ])
  })

  it("adds standard lifecycle logs without workflow scaffolding", () => {
    const events: Log.Event[] = []
    const domainError = { _tag: "DomainError", message: "not found" } as const
    const program = Fx.gen({
      operation: "document.load",
      kind: "server",
      fields: { documentId: "doc_1" },
    })(function* () {
      return yield* Fx.err(domainError)
    })

    const exit = Fx.runSync(Provide.layers(Log.layer({ log: (event) => events.push(event) }))(program))

    expect(exit).toEqual(Exit.err(domainError))
    expect(events.map((event) => event.message)).toEqual(["fx.operation.started", "fx.operation.completed"])
    expect(events[0]).toMatchObject({
      level: "debug",
      fields: {
        documentId: "doc_1",
        "operation.name": "document.load",
        "operation.kind": "server",
      },
    })
    expect(events[1]).toMatchObject({
      level: "info",
      fields: {
        documentId: "doc_1",
        "operation.name": "document.load",
        "operation.kind": "server",
        "operation.outcome": "Err",
        "operation.error": domainError,
      },
    })
  })

  it("orders lifecycle observation inside span start and completion", () => {
    const order: string[] = []
    const tracer: Trace.Tracer = {
      startSpan: ({ name, kind }) => {
        order.push("span.started")
        return {
          name,
          kind,
          context: { traceId: "trace", spanId: "span" },
          attribute: () => undefined,
          event: () => undefined,
          end: () => order.push("span.completed"),
        }
      },
    }
    const observers = Layer.merge(
      Trace.layer(tracer),
      Operation.observerLayer({ observe: (event) => order.push(`operation.${event._tag.toLowerCase()}`) }),
    )
    // oxlint-disable-next-line require-yield -- The lifecycle ordering is the behavior under test.
    const program = Fx.gen("ordered.operation")(function* () {
      return 1
    })

    expect(Fx.runSync(Provide.layers(observers)(program))).toEqual(Exit.ok(1))
    expect(order).toEqual(["span.started", "operation.started", "operation.completed", "span.completed"])
  })

  it("observes fiber interruption without capture and replay scaffolding", async () => {
    const events: Operation.Event[] = []
    const logEvents: Log.Event[] = []
    let markStarted: () => void = () => {}
    const started = new Promise<void>((resolve) => {
      markStarted = resolve
    })
    const observers = Layer.merge(
      Operation.observerLayer({ observe: (event) => events.push(event) }),
      Log.layer({ log: (event) => logEvents.push(event) }),
    )
    const program = Provide.layers(observers)(
      Fx.gen("interruptible.operation")(function* () {
        markStarted()
        while (true) yield* Fx.yieldNow()
      }),
    )

    const fiber = Fx.runFork(program)
    await started
    const exit = await fiber.interrupt()

    expect(exit).toEqual(Exit.interrupted(fiber.id))
    expect(events.map((event) => event._tag)).toEqual(["Started", "Completed"])
    expect(events[1]).toMatchObject({
      _tag: "Completed",
      operation: "interruptible.operation",
      exit,
    })
    expect(logEvents[1]).toMatchObject({
      message: "fx.operation.completed",
      fields: {
        "operation.outcome": "Interrupted",
        "operation.interrupted_fiber_id": fiber.id,
      },
    })
    expect(logEvents[1]?.fields).not.toHaveProperty("operation.interruptor_fiber_id")
  })
})
