import { from, toMillis } from "../duration/duration.ts"
import type { Input } from "../duration/duration.ts"
import { makeFx } from "../fx/fx.make.ts"
import type { Fx } from "../fx/fx.types.ts"
import { Request } from "./server.request.ts"
import type { Key } from "./server.request.ts"

export type Origin = "*" | ReadonlyArray<string> | ((origin: string) => boolean)
export type Cors = {
  /** Defaults to `"*"`. A list or predicate echoes the request's origin when it matches. */
  readonly origin?: Origin
  /** Defaults to `GET, HEAD, PUT, PATCH, POST, DELETE`. */
  readonly methods?: ReadonlyArray<string>
  /** Request headers a preflight allows. Defaults to echoing `access-control-request-headers`. */
  readonly headers?: ReadonlyArray<string>
  /** Response headers the browser may read. */
  readonly expose?: ReadonlyArray<string>
  readonly credentials?: boolean
  /** How long the browser may cache a preflight. */
  readonly maxAge?: Input
}

const methods = ["GET", "HEAD", "PUT", "PATCH", "POST", "DELETE"]

function vary(headers: Headers, name: string): void {
  const current = headers.get("vary")
  if (current === null) headers.set("vary", name)
  else if (
    !current
      .toLowerCase()
      .split(/\s*,\s*/u)
      .includes(name.toLowerCase())
  )
    headers.set("vary", `${current}, ${name}`)
}

/**
 * Answer CORS preflights with 204 without running the app, and add CORS
 * headers to every other response. Apply it after `Server.respond`, so
 * failures carry the headers too.
 */
export function cors(options: Cors = {}): <E, R>(app: Fx<Response, E, R>) => Fx<Response, E, R | Key> {
  const origin = options.origin ?? "*"
  let age: number | undefined
  if (options.maxAge !== undefined) {
    const parsed = from(options.maxAge)
    if (parsed._tag === "Err") throw parsed.error
    age = Math.floor(toMillis(parsed.value) / 1000)
  }
  const allowed = (options.methods ?? methods).join(", ")

  /** The `access-control-allow-origin` value, or undefined when this origin is not allowed. */
  function allow(requested: string | null, headers: Headers): string | undefined {
    if (origin === "*") {
      if (options.credentials !== true || requested === null) return "*"
      vary(headers, "Origin")
      return requested
    }
    vary(headers, "Origin")
    if (requested === null) return undefined
    const matches = typeof origin === "function" ? origin(requested) : origin.includes(requested)
    return matches ? requested : undefined
  }

  function decorate(request: globalThis.Request, headers: Headers): void {
    const value = allow(request.headers.get("origin"), headers)
    if (value === undefined) return
    headers.set("access-control-allow-origin", value)
    if (options.credentials === true) headers.set("access-control-allow-credentials", "true")
    if (options.expose !== undefined) headers.set("access-control-expose-headers", options.expose.join(", "))
  }

  return <E, R>(app: Fx<Response, E, R>) =>
    makeFx<Response, E, R | Key>(function* () {
      const request = yield* Request
      const preflight =
        request.method === "OPTIONS" &&
        request.headers.has("origin") &&
        request.headers.has("access-control-request-method")
      if (preflight) {
        const headers = new Headers()
        decorate(request, headers)
        headers.set("access-control-allow-methods", allowed)
        if (options.headers === undefined) {
          vary(headers, "Access-Control-Request-Headers")
          const requested = request.headers.get("access-control-request-headers")
          if (requested !== null) headers.set("access-control-allow-headers", requested)
        } else headers.set("access-control-allow-headers", options.headers.join(", "))
        if (age !== undefined) headers.set("access-control-max-age", String(age))
        return new Response(null, { status: 204, headers })
      }
      const response = yield* app
      const headers = new Headers(response.headers)
      decorate(request, headers)
      return new Response(response.body, { status: response.status, statusText: response.statusText, headers })
    })
}
