import { createServer } from "node:http"
import type { IncomingMessage, ServerResponse } from "node:http"
import { Readable } from "node:stream"
import { pipeline } from "node:stream/promises"
import type { ReadableStream as NodeStream } from "node:stream/web"

/**
 * Listen on Node with an http app, as a layer the runtime owns.
 *
 * @module
 */
import * as Context from "../../context/context.ts"
import { TaggedError } from "../../data/data.ts"
import { from, toMillis } from "../../duration/duration.ts"
import type { Input } from "../../duration/duration.ts"
import { makeFx } from "../../fx/fx.make.ts"
import { closeChildren, getRuntimeState, interruptibleAsync, runLifecycle, runRoot } from "../../fx/fx.runtime.ts"
import { promise } from "../../fx/fx.ts"
import type { Fx } from "../../fx/fx.types.ts"
import { makePrimitiveLayer } from "../../layer/layer.internal.ts"
import type { Layer } from "../../layer/layer.types.ts"
import { err as resultErr, ok as resultOk } from "../../result/result.ts"
import type { Result } from "../../result/result.types.ts"
import { tag } from "../../service/service.ts"
import type { Key as ServiceKey } from "../../service/service.ts"
import { serve as serving } from "../server.handler.ts"
import type { Handled, Start } from "../server.handler.ts"
import type { Key as RequestKey } from "../server.request.ts"

/* oxlint-disable no-unsafe-type-assertion -- Node's web stream types differ from the DOM lib's. */

/** Where the server listens. */
export type Address = { readonly port: number; readonly host: string }
export const Address = tag<Address>()("@understudy-build/fx/http/node/Address")
export type Key = ServiceKey<typeof Address>

/** The server could not listen, for example because the port is taken. */
export class ListenError extends TaggedError("ListenError")<{ readonly cause: unknown }> {}

export type Options = {
  /** Defaults to 0: the OS picks a port, which `Node.Address` reports. */
  readonly port?: number
  /** Defaults to `"localhost"`. */
  readonly host?: string
  /** How long in-flight requests may finish once shutdown starts. Defaults to 0. */
  readonly drain?: Input
}

/**
 * A body stream that attaches to the Node request on first read. A body the
 * app never reads stays unattached, so Node drains it when the response ends
 * and the keep-alive connection stays usable.
 */
function lazy(message: IncomingMessage): ReadableStream<Uint8Array> {
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined
  return new ReadableStream<Uint8Array>(
    {
      async pull(controller) {
        reader ??= (Readable.toWeb(message) as ReadableStream<Uint8Array>).getReader()
        const { done, value } = await reader.read()
        if (done) controller.close()
        else controller.enqueue(value)
      },
      async cancel(reason) {
        await reader?.cancel(reason)
      },
    },
    { highWaterMark: 0 },
  )
}

/** Rebuild the Node request as a Web `Request` whose signal aborts when the client goes away first. */
function incoming(message: IncomingMessage, signal: AbortSignal): Request {
  const headers = new Headers()
  for (let index = 0; index < message.rawHeaders.length; index += 2) {
    headers.append(message.rawHeaders[index] ?? "", message.rawHeaders[index + 1] ?? "")
  }
  const method = message.method ?? "GET"
  // Set the path on a fixed origin: parsing the target against a base would read `//evil/row` as a host.
  const url = new URL(`http://${message.headers.host ?? "localhost"}`)
  const target = message.url ?? "/"
  const query = target.indexOf("?")
  url.pathname = query === -1 ? target : target.slice(0, query)
  url.search = query === -1 ? "" : target.slice(query)
  const body = method === "GET" || method === "HEAD" ? null : lazy(message)
  return new Request(url, { method, headers, body, signal, ...(body === null ? {} : { duplex: "half" }) })
}

async function outgoing(response: Response, reply: ServerResponse): Promise<void> {
  reply.statusCode = response.status
  for (const [name, value] of response.headers) if (name !== "set-cookie") reply.setHeader(name, value)
  const cookies = response.headers.getSetCookie()
  if (cookies.length > 0) reply.setHeader("set-cookie", cookies)
  if (response.body === null) {
    reply.end()
    return
  }
  await pipeline(Readable.fromWeb(response.body as NodeStream<Uint8Array>), reply)
}

function millis(input: Input | undefined): number {
  if (input === undefined) return 0
  const parsed = from(input)
  if (parsed._tag === "Err") throw parsed.error
  return toMillis(parsed.value)
}

/**
 * Listen with `node:http` and serve `app` until the graph closes. Request
 * fibers run with the services of the graph that built this layer, so give
 * it the app's services with `Layer.provide`: they then build first and
 * release after the server.
 *
 * Release stops accepting, waits up to `drain` for in-flight requests,
 * interrupts the rest (they answer 503), then closes the listener.
 *
 * @example
 * ```ts
 * const ServerLive = pipe(Node.serve(app, { port: 4000, drain: "10 seconds" }), Layer.provide(AppLive))
 * const opened = await Runtime.open(ServerLive)
 * ```
 */
export function serve<E, Needed>(
  app: Fx<Response, E, Needed> & Handled<E>,
  options: Options = {},
): Layer<Key, ListenError, Exclude<Needed, RequestKey>> {
  const drain = millis(options.drain)
  return makePrimitiveLayer({
    label: "Node.serve",
    outputs: [Address],
    build: (scope) =>
      makeFx<Context.Context<Key>, ListenError>(function* () {
        const state = yield* getRuntimeState()
        const running = new Set<{ readonly interrupt: () => Promise<unknown> }>()
        const start: Start = (fx) => {
          const fiber = runRoot(runLifecycle(fx, { run: closeChildren }), state)
          running.add(fiber)
          void fiber.await().finally(() => running.delete(fiber))
          return fiber
        }
        const fetch = serving(app as Fx<Response, never, unknown>, start)
        /** Requests whose response is still being produced or written. */
        const inflight = new Set<Promise<void>>()

        let closing = false
        const server = createServer((message, reply) => {
          // After shutdown starts, a keep-alive socket can still carry a request: refuse it before a fiber starts.
          if (closing) {
            reply.writeHead(503, { connection: "close" }).end()
            return
          }
          const controller = new AbortController()
          reply.once("close", () => {
            if (!reply.writableFinished) controller.abort()
          })
          let request: Request
          try {
            request = incoming(message, controller.signal)
          } catch {
            reply.statusCode = 400
            reply.end()
            return
          }
          const work = fetch(request)
            .then((response) => outgoing(response, reply))
            .catch(() => {
              reply.destroy()
            })
          inflight.add(work)
          void work.finally(() => inflight.delete(work))
        })

        const host = options.host ?? "localhost"
        yield* interruptibleAsync(
          () =>
            new Promise<Result<undefined, ListenError>>((resolve) => {
              const failed = (cause: unknown) => resolve(resultErr(new ListenError({ cause })))
              server.once("error", failed)
              server.listen({ port: options.port ?? 0, host }, () => {
                server.removeListener("error", failed)
                resolve(resultOk(undefined))
              })
            }),
          () => {
            server.close()
          },
        )

        yield* scope.addFinalizer(() =>
          promise(async () => {
            closing = true
            const stopped = new Promise<void>((resolve) => {
              server.close(() => resolve())
            })
            server.closeIdleConnections()
            let timer: ReturnType<typeof setTimeout> | undefined
            await Promise.race([
              Promise.allSettled(inflight),
              new Promise<void>((resolve) => {
                timer = setTimeout(resolve, drain)
              }),
            ])
            clearTimeout(timer)
            await Promise.allSettled([...running].map((fiber) => fiber.interrupt()))
            // Interrupted requests still write their 503; let them finish before dropping connections.
            await Promise.allSettled(inflight)
            server.closeAllConnections()
            await stopped
          }),
        )

        const address = server.address()
        const port = typeof address === "object" && address !== null ? address.port : 0
        return Context.make(Address, { port, host })
      }),
  })
}
