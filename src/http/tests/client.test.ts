import { describe, expect, it } from "vitest"

import { Fx, Layer, Provide, Runtime, Schedule, Schema, Service, Trace, pipe } from "../../index.ts"
import { Client } from "../index.ts"

const Status = Schema.object({ state: Schema.literal("pending", "done") })

type Wire = (request: Request) => Response | Promise<Response>

/** A fake network: records each request and answers with `reply`. */
function network(reply: Wire) {
  const requests: Request[] = []
  const fetch = async (request: Request) => {
    requests.push(request)
    return reply(request)
  }
  return { requests, fetch }
}

const json = (body: unknown, status = 200) => Response.json(body, { status })

function run<A, E>(fx: Fx.Fx<A, E, Client.Key>, options: Client.Options) {
  return Fx.runPromise(pipe(fx, Provide.layers(Client.layer(options))))
}

describe("Client", () => {
  it("resolves relative URLs against the base and decodes a 2xx body", async () => {
    const wire = network(() => json({ state: "done" }))
    const exit = await run(
      Fx.gen(function* () {
        const response = yield* Client.get("/jobs/1")
        return yield* Client.json(response, Status)
      }),
      { url: "https://api.example.com", fetch: wire.fetch },
    )

    expect(exit).toEqual({ _tag: "Ok", value: { state: "done" } })
    expect(wire.requests[0]?.url).toBe("https://api.example.com/jobs/1")
  })

  it("fails a body read with StatusError on a non-2xx status and leaves the body unread", async () => {
    const wire = network(() => json({ message: "missing" }, 404))
    const exit = await run(
      Fx.gen(function* () {
        return yield* Client.json(yield* Client.get("/jobs/1"), Status)
      }),
      { url: "https://api.example.com", fetch: wire.fetch },
    )

    expect(exit).toMatchObject({ _tag: "Err", error: { _tag: "StatusError", method: "GET", status: 404 } })
    if (exit._tag !== "Err" || exit.error._tag !== "StatusError") throw new Error("expected StatusError")
    expect(await exit.error.response.json()).toEqual({ message: "missing" })
  })

  it("fails with DecodeError when the body is not JSON or misses its schema", async () => {
    const options = (body: string) => ({
      url: "https://api.example.com",
      fetch: network(() => new Response(body)).fetch,
    })
    const read = Fx.gen(function* () {
      return yield* Client.json(yield* Client.get("/jobs/1"), Status)
    })

    expect(await run(read, options("{"))).toMatchObject({ _tag: "Err", error: { _tag: "DecodeError", status: 200 } })
    expect(await run(read, options('{"state":"lost"}'))).toMatchObject({
      _tag: "Err",
      error: { _tag: "DecodeError", cause: { _tag: "SchemaError" } },
    })
  })

  it("fails with TransportError when fetch rejects or the URL is invalid", async () => {
    const offline = network(() => {
      throw new TypeError("fetch failed")
    })

    expect(await run(Client.get("https://api.example.com/jobs"), { fetch: offline.fetch })).toMatchObject({
      _tag: "Err",
      error: { _tag: "TransportError", method: "GET", url: "https://api.example.com/jobs" },
    })
    expect(await run(Client.get("/jobs"), { fetch: offline.fetch })).toMatchObject({
      _tag: "Err",
      error: { _tag: "TransportError", url: "/jobs" },
    })
    expect(offline.requests).toHaveLength(1)
  })

  it("retries transient statuses on idempotent methods and prepares headers on every attempt", async () => {
    const replies = [503, 200]
    const wire = network(() => json({ state: "done" }, replies.shift()))
    const Session = Service.tag<{ readonly token: () => Fx.Fx<string> }>()("Session")
    let issued = 0
    const session = { token: () => Fx.sync(() => `token-${++issued}`) }

    const exit = await Fx.runPromise(
      pipe(
        Fx.gen(function* () {
          return yield* Client.json(yield* Client.get("/jobs/1"), Status)
        }),
        Provide.layers(
          Client.layer({
            url: "https://api.example.com",
            fetch: wire.fetch,
            retry: Schedule.retries(2),
            headers: () =>
              Fx.gen(function* () {
                const current = yield* Session
                return { authorization: `Bearer ${yield* current.token()}` }
              }),
          }),
          Layer.ok(Session, session),
        ),
      ),
    )

    expect(exit).toEqual({ _tag: "Ok", value: { state: "done" } })
    expect(wire.requests.map((request) => request.headers.get("authorization"))).toEqual([
      "Bearer token-1",
      "Bearer token-2",
    ])
  })

  it("resolves header services from the graph that built the layer", async () => {
    const wire = network(() => json({ state: "done" }))
    const Session = Service.tag<{ readonly token: string }>()("Session")
    const ClientLive = pipe(
      Client.layer({
        url: "https://api.example.com",
        fetch: wire.fetch,
        headers: () =>
          Fx.gen(function* () {
            return { authorization: `Bearer ${(yield* Session).token}` }
          }),
      }),
      Layer.provide(Layer.ok(Session, { token: "graph" })),
    )
    const opened = await Runtime.open(ClientLive)
    if (opened._tag !== "Ok") throw new Error("startup failed")

    expect(await opened.value.runPromise(Client.get("/jobs/1"))).toMatchObject({ _tag: "Ok", value: { status: 200 } })
    expect(wire.requests[0]?.headers.get("authorization")).toBe("Bearer graph")
    await opened.value.close()
  })

  it("does not retry a POST, and returns the last transient response once retries run out", async () => {
    const wire = network(() => json({ message: "busy" }, 503))
    const options = { url: "https://api.example.com", fetch: wire.fetch, retry: Schedule.retries(1) }

    const posted = await run(Client.post("/jobs", { json: {} }), options)
    expect(posted).toMatchObject({ _tag: "Ok", value: { status: 503 } })
    expect(wire.requests).toHaveLength(1)

    const fetched = await run(Client.get("/jobs/1"), options)
    expect(fetched).toMatchObject({ _tag: "Ok", value: { status: 503 } })
    expect(wire.requests).toHaveLength(3)
  })

  it("encodes a JSON body through its schema", async () => {
    const wire = network(() => new Response(null, { status: 204 }))
    const Job = Schema.object({ runAt: Schema.date() })

    await run(Client.post("/jobs", { json: { runAt: new Date("2026-11-07T10:00:00.000Z") }, schema: Job }), {
      url: "https://api.example.com",
      fetch: wire.fetch,
    })

    const [request] = wire.requests
    expect(request?.method).toBe("POST")
    expect(request?.headers.get("content-type")).toBe("application/json")
    expect(await request?.json()).toEqual({ runAt: "2026-11-07T10:00:00.000Z" })
  })

  it("opens a client span and sends its traceparent", async () => {
    const wire = network(() => json({ state: "done" }))
    const tracer = Trace.memory()

    await Fx.runPromise(
      pipe(
        Client.get("https://api.example.com/jobs/1?token=secret"),
        Provide.layers(Client.layer({ fetch: wire.fetch }), Trace.layer(tracer)),
      ),
    )

    const [recorded] = tracer.spans
    expect(recorded).toMatchObject({
      name: "HTTP GET",
      kind: "client",
      attributes: {
        "http.request.method": "GET",
        "url.full": "https://api.example.com/jobs/1",
        "http.response.status_code": 200,
      },
    })
    expect(wire.requests[0]?.headers.get("traceparent")).toBe(
      `00-${recorded?.context.traceId}-${recorded?.context.spanId}-01`,
    )
  })

  it("aborts the request when the calling fiber is interrupted", async () => {
    const aborted = Promise.withResolvers<void>()
    const started = Promise.withResolvers<void>()
    const fetch = (request: Request) => {
      request.signal.addEventListener("abort", () => aborted.resolve())
      started.resolve()
      return new Promise<Response>(() => undefined)
    }

    const fiber = Fx.runFork(pipe(Client.get("https://api.example.com/slow"), Provide.layers(Client.layer({ fetch }))))
    await started.promise
    await fiber.interrupt()

    await aborted.promise
    expect(fiber.status()).toBe("Interrupted")
  })
})
