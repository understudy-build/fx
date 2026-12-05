import { describe, expect, expectTypeOf, it } from "vitest"

import { Fx, Layer, Log, Provide, Service, Trace } from "../../index.ts"

type RecordedSpanStart = {
  readonly name: string
  readonly kind: Trace.SpanKind
  readonly attributes: Record<string, unknown>
}

const makeRecordingTracer = () => {
  const starts: RecordedSpanStart[] = []
  const ended: Array<{ readonly name: string; readonly exitTag: string }> = []
  const events: Array<{
    readonly span: string
    readonly event: string
    readonly attributes?: Record<string, unknown>
  }> = []

  const tracer: Trace.Tracer = {
    startSpan: ({ name, kind, attributes, parent }) => {
      starts.push({ name, kind, attributes })

      return {
        name,
        kind,
        context: {
          traceId: parent === undefined ? `trace-${name}` : ("context" in parent ? parent.context : parent).traceId,
          spanId: `${name}-span`,
        },
        attribute: () => undefined,
        event: (event, eventAttributes) =>
          events.push(
            eventAttributes === undefined ? { span: name, event } : { span: name, event, attributes: eventAttributes },
          ),
        end: (exit) => ended.push({ name, exitTag: exit._tag }),
      }
    },
  }

  return { tracer, starts, ended, events }
}

const makeObservabilityLayer = (events: Log.Event[], tracer: Trace.Tracer) =>
  Layer.merge(
    Log.layer({
      log: (event) => events.push(event),
    }),
    Trace.layer(tracer),
  )

describe("Fx.gen operation observability", () => {
  it("scopes a string operation around automatic lifecycle and explicit business logs", () => {
    const logEvents: Log.Event[] = []
    const trace = makeRecordingTracer()

    const program = Fx.gen("document.normalize")(function* () {
      const span = yield* Trace.current()
      yield* Log.info("document.normalized", { format: "markdown" })
      return span?.name
    })

    const exit = Fx.runSync(Provide.layers(makeObservabilityLayer(logEvents, trace.tracer))(program))

    expect(exit).toEqual({
      _tag: "Ok",
      value: "document.normalize",
    })
    expect(logEvents.map((event) => event.message)).toEqual([
      "fx.operation.started",
      "document.normalized",
      "fx.operation.completed",
    ])
    expect(logEvents[0]?.fields).toMatchObject({
      "operation.name": "document.normalize",
      "operation.kind": "internal",
    })
    expect(logEvents[1]?.fields).toEqual({ format: "markdown" })
    expect(logEvents[2]?.fields).toMatchObject({
      "operation.name": "document.normalize",
      "operation.kind": "internal",
      "operation.outcome": "Ok",
    })
    expect(logEvents[0]?.timings[0]?.label).toBe("document.normalize")
    expect(logEvents[0]?.trace?.spanName).toBe("document.normalize")
    expect(trace.starts).toEqual([
      {
        name: "document.normalize",
        kind: "internal",
        attributes: {},
      },
    ])
    expect(trace.ended).toEqual([{ name: "document.normalize", exitTag: "Ok" }])
  })

  it("shares operation fields with logs and the initial trace span", async () => {
    const logEvents: Log.Event[] = []
    const trace = makeRecordingTracer()
    const fields = {
      requestId: "req_alpha",
      method: "POST",
      route: "/teams",
      userId: "user_alpha",
    }

    const program = Fx.gen({
      operation: "team.create",
      kind: "server",
      fields,
    })(function* () {
      yield* Fx.promise(() => Promise.resolve())
      yield* Log.info("team.created", { teamId: "team_alpha" })
      return "team_alpha"
    })

    const exit = await Fx.runPromise(Provide.layers(makeObservabilityLayer(logEvents, trace.tracer))(program))

    expect(exit).toEqual({
      _tag: "Ok",
      value: "team_alpha",
    })
    expect(trace.starts).toEqual([
      {
        name: "team.create",
        kind: "server",
        attributes: fields,
      },
    ])
    expect(trace.ended).toEqual([{ name: "team.create", exitTag: "Ok" }])
    expect(logEvents[0]).toMatchObject({
      level: "debug",
      message: "fx.operation.started",
      fields: {
        ...fields,
        "operation.name": "team.create",
        "operation.kind": "server",
      },
      timings: [{ label: "team.create" }],
      trace: { spanName: "team.create" },
    })
    expect(logEvents[1]?.fields).toEqual({
      ...fields,
      teamId: "team_alpha",
    })
    expect(logEvents[2]?.fields).toMatchObject({
      ...fields,
      "operation.name": "team.create",
      "operation.kind": "server",
      "operation.outcome": "Ok",
    })
    expect(trace.events.map((event) => event.event)).toEqual(["log.info"])
  })

  it("resolves parameterized operation callbacks when the workflow is called", () => {
    const logEvents: Log.Event[] = []
    const trace = makeRecordingTracer()
    const order: string[] = []

    const getDocument = Fx.gen({
      operation: (documentId: string) => {
        order.push(`operation:${documentId}`)
        return "document.getById"
      },
      kind: (documentId: string) => {
        order.push(`kind:${documentId}`)
        return "server" as const
      },
      fields: (documentId: string) => {
        order.push(`fields:${documentId}`)
        return { documentId }
      },
      // oxlint-disable-next-line require-yield -- This verifies deferred execution for a generator with no effects.
    })(function* (documentId: string) {
      order.push(`body:${documentId}`)
      return documentId
    })

    expect(order).toEqual([])

    const program = getDocument("doc_alpha")

    expect(order).toEqual(["operation:doc_alpha", "kind:doc_alpha", "fields:doc_alpha"])

    const exit = Fx.runSync(Provide.layers(makeObservabilityLayer(logEvents, trace.tracer))(program))

    expect(exit).toEqual({
      _tag: "Ok",
      value: "doc_alpha",
    })
    expect(order).toEqual(["operation:doc_alpha", "kind:doc_alpha", "fields:doc_alpha", "body:doc_alpha"])
    expect(trace.starts).toEqual([
      {
        name: "document.getById",
        kind: "server",
        attributes: { documentId: "doc_alpha" },
      },
    ])
    expect(logEvents).toHaveLength(2)
    expect(logEvents[0]?.fields).toMatchObject({
      documentId: "doc_alpha",
      "operation.name": "document.getById",
      "operation.kind": "server",
    })
    expect(logEvents[1]?.fields).toMatchObject({
      documentId: "doc_alpha",
      "operation.name": "document.getById",
      "operation.kind": "server",
      "operation.outcome": "Ok",
    })
  })

  it("preserves sync value, error, and requirement channels", () => {
    type ConfigService = {
      readonly enabled: boolean
    }
    const Config = Service.tag<ConfigService>()("OperationConfig")

    const workflow = Fx.gen("typed.operation")(function* () {
      const config = yield* Config
      if (!config.enabled) {
        return yield* Fx.err("disabled" as const)
      }
      return 1
    })

    expectTypeOf(workflow).toMatchTypeOf<Fx.Fx<number, "disabled", "OperationConfig">>()

    const exit = Fx.runSync(Provide.service(Config, { enabled: false })(workflow))

    expect(exit).toEqual({
      _tag: "Err",
      error: "disabled",
    })
  })

  it("preserves async parameterized workflow shape", () => {
    const getValue = Fx.gen("typed.async-operation")(function* (value: number) {
      yield* Fx.promise(() => Promise.resolve())
      return value.toString()
    })

    const program = getValue(42)

    expectTypeOf(program).toEqualTypeOf<Fx.Fx<string>>()
  })

  it("keeps operation callback parameters tied to generator parameters", () => {
    const zeroArgCallbackOptions = Fx.gen({
      operation: () => "typed.zero-arg-operation",
    })(function* () {
      yield* Fx.ok(undefined)
      return 1
    })

    const staticOptions = Fx.gen({
      operation: "typed.static-operation",
      fields: { source: "test" },
    })(function* (id: number) {
      yield* Fx.ok(undefined)
      return id
    })

    const callbackOptions = Fx.gen({
      operation: (id: string) => id.toUpperCase(),
    })

    expectTypeOf(zeroArgCallbackOptions).toEqualTypeOf<Fx.Fx<number>>()
    expectTypeOf(staticOptions(1)).toEqualTypeOf<Fx.Fx<number>>()

    const _assertTypeErrors = () => {
      // @ts-expect-error operation callback parameters must match generator parameters.
      callbackOptions(function* (id: number) {
        yield* Fx.ok(undefined)
        return id
      })
    }
    void _assertTypeErrors
  })
})
