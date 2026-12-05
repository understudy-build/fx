import { make as contextOf, merge } from "../context/context.ts"
import type { Context } from "../context/context.ts"
/**
 * An HTTP client service over fetch: typed transport, status and decode
 * errors, transient retry, and trace propagation.
 *
 * @module
 */
import { millis } from "../duration/duration.ts"
import type { Exit } from "../exit/exit.ts"
import { makeFx } from "../fx/fx.make.ts"
import { captureExit, getRuntimeState, interruptibleAsync, replayExit, withRuntimeState } from "../fx/fx.runtime.ts"
import { sleep } from "../fx/fx.ts"
import type { Fx, FxYield } from "../fx/fx.types.ts"
import { makePrimitiveLayer } from "../layer/layer.internal.ts"
import type { Layer } from "../layer/layer.types.ts"
import { err as resultErr, ok as resultOk } from "../result/result.ts"
import type { Retry } from "../schedule/schedule.ts"
import { decode, encode } from "../schema/schema.ts"
import type { Any, Type } from "../schema/schema.types.ts"
import { tag } from "../service/service.ts"
import type { Key as ServiceKey } from "../service/service.ts"
import { set as setAttributes, span, spanContext } from "../trace/trace.ts"
import { DecodeError, StatusError, TransportError } from "./client.errors.ts"
import { body, described, sent } from "./client.internal.ts"
import { format } from "./trace-context.ts"

export { DecodeError, StatusError, TransportError } from "./client.errors.ts"

/** Sends one request. Statuses are not errors here; body readers check them. */
export type Client = {
  readonly execute: (input: string | URL | Request, init?: RequestInit) => Fx<Response, TransportError>
}

/** The client service. */
export const Tag = tag<Client>()("@understudy-build/fx/http/Client")
export type Key = ServiceKey<typeof Tag>

export type Method = "GET" | "HEAD" | "OPTIONS" | "POST" | "PUT" | "PATCH" | "DELETE"

export type Options<R = never> = {
  /** Base URL that relative request URLs resolve against. In a browser, defaults to the page. */
  readonly url?: string | URL
  /** Runs on every attempt, so a retried request gets a fresh token. Merges over the request's own headers. */
  readonly headers?: () => Fx<HeadersInit, never, R>
  /**
   * Retries transport errors and statuses 408, 429, 500, 502, 503 and 504 for
   * GET, HEAD, OPTIONS, PUT and DELETE. Pass `methods` to retry other methods.
   * After the last attempt the caller gets the last response or error.
   */
  readonly retry?: Retry | { readonly schedule: Retry; readonly methods: ReadonlyArray<Method> }
  /** Replaces `globalThis.fetch`. A fetch handler such as `Server.handler(app, runtime)` fits. */
  readonly fetch?: (request: Request) => Promise<Response>
}

/** A request body: JSON encoded through `schema`, plain JSON, or any fetch body. */
export type Init<S extends Any = never> = Omit<RequestInit, "signal" | "method" | "body"> &
  (
    | { readonly body?: BodyInit | null; readonly json?: never; readonly schema?: never }
    | { readonly json: unknown; readonly schema?: never }
    | { readonly json: Type<S>; readonly schema: S }
  )

const transient = new Set([408, 429, 500, 502, 503, 504])
const idempotent: ReadonlyArray<Method> = ["GET", "HEAD", "OPTIONS", "PUT", "DELETE"]

function location(): string | undefined {
  const page: unknown = Reflect.get(globalThis, "location")
  return typeof page === "object" && page !== null && "href" in page && typeof page.href === "string"
    ? page.href
    : undefined
}

/** The URL as span attributes see it: no credentials, query or fragment, which may hold secrets. */
function redact(url: URL): string {
  return `${url.origin}${url.pathname}`
}

type Policy = { readonly schedule: Retry; readonly methods: ReadonlyArray<string> }

function policyOf(retry: Options["retry"]): Policy | undefined {
  if (retry === undefined) return undefined
  return "schedule" in retry ? retry : { schedule: retry, methods: idempotent }
}

/** Run `attempt` again after a transport error or a transient status, until the schedule runs out. */
function retrying<R>(attempt: () => Fx<Response, TransportError, R>, schedule: Retry): Fx<Response, TransportError, R> {
  return makeFx(function* (): Generator<FxYield<TransportError, R>, Response, unknown> {
    for (let retry = 1; ; retry += 1) {
      const exit: Exit<Response, TransportError> = yield* captureExit(attempt())
      const last = retry > schedule.retries
      if (exit._tag === "Ok") {
        if (last || !transient.has(exit.value.status)) return exit.value
        const body = exit.value.body
        // Free the connection before the next attempt.
        if (body !== null)
          yield* interruptibleAsync(
            () =>
              body.cancel().then(
                () => resultOk(undefined),
                () => resultOk(undefined),
              ),
            noop,
          )
      } else if (exit._tag !== "Err" || last) return yield* replayExit<Response, TransportError>(exit)
      const delay = schedule.delayForAttempt(retry)
      if (delay > 0) yield* sleep(millis(delay))
    }
  })
}

function noop(): void {}

function client<R>(options: Options<R>, built: Context<unknown>): Client {
  const send = options.fetch ?? ((request: Request) => globalThis.fetch(request))
  const policy = policyOf(options.retry)

  function attempt(input: string | URL | Request, init: RequestInit | undefined, url: URL, method: string) {
    return span(`HTTP ${method}`, {
      kind: "client",
      attributes: {
        "http.request.method": method,
        "url.full": redact(url),
        "server.address": url.hostname,
        ...(url.port === "" ? {} : { "server.port": Number(url.port) }),
      },
    })(
      makeFx<Response, TransportError, R>(function* () {
        const controller = new AbortController()
        const headers = new Headers(input instanceof Request ? input.headers : undefined)
        for (const [name, value] of new Headers(init?.headers)) headers.set(name, value)
        if (options.headers !== undefined) {
          // The graph that built the layer provides the services `headers` needs; the caller's own services win.
          const prepared = withRuntimeState(
            options.headers(),
            (state) => ({
              ...state,
              services: merge(built, state.services),
            }),
            { restore: (parent, nested) => ({ ...nested, services: parent.services }) },
          )
          for (const [name, value] of new Headers(yield* prepared)) headers.set(name, value)
        }
        const context = yield* spanContext()
        const parent = context === undefined ? undefined : format(context)
        if (parent !== undefined) headers.set("traceparent", parent)
        const request = new Request(input instanceof Request ? input.clone() : url, {
          ...init,
          method,
          headers,
          signal: controller.signal,
        })
        const response = yield* interruptibleAsync(
          async () => {
            try {
              return resultOk(await send(request))
            } catch (cause) {
              return resultErr(new TransportError({ method, url: url.href, cause }))
            }
          },
          () => {
            controller.abort()
          },
        )
        sent.set(response, { method, controller })
        yield* setAttributes({ "http.response.status_code": response.status })
        return response
      }),
    )
  }

  function execute(input: string | URL | Request, init?: RequestInit): Fx<Response, TransportError, R> {
    return makeFx<Response, TransportError, R>(function* () {
      const method = (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase()
      const raw = input instanceof Request ? input.url : String(input)
      let url: URL
      try {
        url = new URL(raw, options.url ?? location())
      } catch (cause) {
        return yield* new TransportError({ method, url: raw, cause })
      }
      const once = () => attempt(input, init, url, method)
      if (policy === undefined || !policy.methods.includes(method)) return yield* once()
      return yield* retrying(once, policy.schedule)
    })
  }

  // oxlint-disable-next-line no-unsafe-type-assertion -- `headers` runs in the requesting fiber, whose graph provides R.
  return { execute: execute as Client["execute"] }
}

/**
 * Provide the client. The services `headers` needs come from the graph that
 * builds this layer, such as through `Layer.provide`, or from the fiber that
 * sends the request.
 *
 * @example
 * ```ts
 * const ApiClient = Client.layer({ url: "https://api.example.com", retry: Schedule.retries(2) })
 * // => Layer<Client.Key>
 * ```
 */
export function layer<R = never>(options: Options<R> = {}): Layer<Key, never, R> {
  return makePrimitiveLayer<Key, never, R>({
    label: "Client.layer",
    outputs: [Tag],
    build: () =>
      makeFx<Context<Key>, never, R>(function* () {
        const state = yield* getRuntimeState()
        return contextOf(Tag, client(options, state.services))
      }),
  })
}

/** Send a prepared request, or a URL with fetch's options. */
export const execute = (input: string | URL | Request, init?: RequestInit): Fx<Response, TransportError, Key> =>
  makeFx<Response, TransportError, Key>(function* () {
    const client = yield* Tag
    return yield* client.execute(input, init)
  })

function verb(method: Method) {
  return <S extends Any = never>(url: string | URL, init?: Init<S>): Fx<Response, TransportError, Key> => {
    if (init === undefined || init.json === undefined) return execute(url, { ...init, method })
    const { json: value, schema, ...rest } = init
    const headers = new Headers(rest.headers)
    if (!headers.has("content-type")) headers.set("content-type", "application/json")
    let body: string
    if (schema === undefined) body = JSON.stringify(value)
    else {
      const encoded = encode(schema, value)
      // A value the schema rejects already passed its type: this is a bug, so it is a defect.
      if (encoded._tag === "Err") throw new Error("Request body encoding failed", { cause: encoded.error })
      body = JSON.stringify(encoded.value)
    }
    return execute(url, { ...rest, headers, method, body })
  }
}

export const get = verb("GET")
export const post = verb("POST")
export const put = verb("PUT")
export const patch = verb("PATCH")
const delete_ = verb("DELETE")
export { delete_ as delete }

/** Read a 2xx body; interruption aborts the request that produced it. */
function read(response: Response): Fx<string, StatusError | TransportError> {
  return makeFx<string, StatusError | TransportError>(function* () {
    const { method, url } = described(response)
    if (response.status < 200 || response.status > 299)
      return yield* new StatusError({ method, url, status: response.status, response })
    return yield* body(response)
  })
}

/** The 2xx body as text. */
export const text = (response: Response): Fx<string, StatusError | TransportError> => read(response)

/** The 2xx body as JSON decoded through `schema`. */
export const json = <S extends Any>(
  response: Response,
  schema: S,
): Fx<Type<S>, StatusError | DecodeError | TransportError> =>
  makeFx<Type<S>, StatusError | DecodeError | TransportError>(function* () {
    const body = yield* read(response)
    const { method, url } = described(response)
    let parsed: unknown
    try {
      parsed = JSON.parse(body)
    } catch (cause) {
      return yield* new DecodeError({ method, url, status: response.status, cause })
    }
    const decoded = decode(schema, parsed)
    if (decoded._tag === "Err")
      return yield* new DecodeError({ method, url, status: response.status, cause: decoded.error })
    return decoded.value
  })
