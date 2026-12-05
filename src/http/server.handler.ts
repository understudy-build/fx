import type { Exit } from "../exit/exit.ts"
import { makeFx } from "../fx/fx.make.ts"
import { awaitRun, runLifecycle } from "../fx/fx.runtime.ts"
import type { Fx } from "../fx/fx.types.ts"
import { error as logError, info as logInfo, withFields } from "../log/log.ts"
import { service } from "../provide/provide.ts"
import type { Runtime } from "../runtime/runtime.ts"
import { Request } from "./server.request.ts"
import type { Key } from "./server.request.ts"
import { reply } from "./server.response.ts"
import { templates } from "./server.router.ts"

/** Starts one root fiber; `Runtime.runFork` for a fetch handler, the graph's state for a Node layer. */
export type Start = (fx: Fx<Response, never>) => {
  await(): Promise<Exit<Response, never>>
  interrupt(): Promise<unknown>
}

const requestId = /^[A-Za-z0-9._-]{1,128}$/u

function statusOf(exit: Exit<Response, unknown>): number {
  switch (exit._tag) {
    case "Ok":
      return exit.value.status
    case "Interrupted":
      return 503
    case "Err":
    case "Defect":
      return 500
  }
}

/** Run each request on its own root fiber: request id, access log, defects as 500, interruption as 503. */
export function serve(
  app: Fx<Response, never, unknown>,
  start: Start,
): (request: globalThis.Request) => Promise<Response> {
  return async (request) => {
    const incoming = request.headers.get("x-request-id")
    const id = incoming !== null && requestId.test(incoming) ? incoming : crypto.randomUUID()
    const started = performance.now()
    const logged = (exit: Exit<Response, unknown>) =>
      makeFx(function* () {
        if (exit._tag === "Defect" || exit._tag === "Err") {
          const cause = exit._tag === "Defect" ? exit.defect : exit.error
          yield* logError("HTTP request failed", { cause })
        }
        yield* logInfo("http.request.completed", {
          method: request.method,
          route: templates.get(request),
          status: statusOf(exit),
          durationMs: Math.round(performance.now() - started),
        })
      })
    const program = withFields({ requestId: id })(
      runLifecycle(service(Request, request)(app), {
        run: (exit) => logged(exit as Exit<Response, unknown>),
      }),
    ) as Fx<Response, never>
    const exit = await awaitRun(() => start(program), { signal: request.signal })
    let response: Response
    if (exit._tag === "Ok") response = exit.value
    else if (exit._tag === "Interrupted") response = reply({ message: "Service unavailable" }, { status: 503 })
    else response = reply({ message: "Internal server error" }, { status: 500 })
    const headers = new Headers(response.headers)
    headers.set("x-request-id", id)
    if (exit._tag === "Interrupted") headers.set("connection", "close")
    return new Response(response.body, { status: response.status, statusText: response.statusText, headers })
  }
}

type Check<Condition extends boolean, Message extends string> = [Condition] extends [true]
  ? unknown
  : { readonly [K in Message]: never }
export type Handled<E> = Check<[E] extends [never] ? true : false, "Map every error with Server.respond before serving">
type Provided<Needed, R> = Check<[Exclude<Needed, Key>] extends [R] ? true : false, "Missing service provider">

/**
 * Compile an app into a fetch handler that runs each request on `runtime`.
 * The caller owns the runtime; the handler never closes it.
 *
 * @example
 * ```ts
 * const fetch = Server.handler(app, runtime)
 * const response = await fetch(new Request("http://localhost/api/v1/folders/folder_1"))
 * ```
 */
export function handler<E, Needed, R>(
  app: Fx<Response, E, Needed> & Handled<E>,
  runtime: Runtime<R> & Provided<Needed, R>,
): (request: globalThis.Request) => Promise<Response> {
  /* oxlint-disable no-unsafe-type-assertion -- the checks above proved the app cannot fail and the runtime provides its services. */
  const owned = runtime as Runtime<unknown>
  return serve(app as Fx<Response, never, unknown>, (fx) => owned.runFork(fx))
  /* oxlint-enable no-unsafe-type-assertion */
}
