import { makeFx } from "../fx/fx.make.ts"
import { captureExit, replayExit } from "../fx/fx.runtime.ts"
import type { Fx } from "../fx/fx.types.ts"
import { encode } from "../schema/schema.ts"
import type { Any } from "../schema/schema.types.ts"
import type { Endpoint, Listed, Parts, Spec, Success } from "./api.endpoint.ts"
import { statusOf } from "./api.endpoint.ts"
import type { InvalidRequest, PayloadTooLarge, UnsupportedMediaType } from "./server.failures.ts"
import { body, decoded, headers, headersOf, query, Request, searchOf } from "./server.request.ts"
import type { Key } from "./server.request.ts"
import { empty, reply } from "./server.response.ts"
import type { Contract, Method } from "./server.route.ts"

/** Built-in failures decoding the declared parts can raise. */
type PartErrors<S> =
  | (S extends { readonly params: Any } | { readonly query: Any } | { readonly headers: Any } | { readonly body: Any }
      ? InvalidRequest
      : never)
  | (S extends { readonly body: Any } ? PayloadTooLarge | UnsupportedMediaType : never)

function encoded(schema: Any, value: unknown): unknown {
  const result = encode(schema, value)
  // A value the schema rejects already passed its type: this is a bug, so it is a defect.
  if (result._tag === "Err") throw new Error("Response encoding failed", { cause: result.error })
  return result.value
}

function tagOf(error: unknown): string | undefined {
  return typeof error === "object" && error !== null && "_tag" in error && typeof error._tag === "string"
    ? error._tag
    : undefined
}

/**
 * Serve an endpoint. The handler receives the declared parts decoded and
 * returns the success value, which encodes through `success`. A listed error
 * answers with its status and schema, even when middleware raised it; any
 * other error stays on the route for `Server.respond`.
 *
 * @example
 * ```ts
 * const getFolderRoute = Api.implement(getFolder, ({ params }) => readFolder(params.folderId))
 * ```
 */
export function implement<M extends Method, P extends string, S extends Spec, E, R>(
  endpoint: Endpoint<M, P, S>,
  handler: (parts: Parts<P, S>) => Fx<Success<S>, E, R>,
): Contract<E | PartErrors<S>, R | Key, Listed<S>, `${M} ${P}`> {
  const { spec } = endpoint
  const status = statusOf(spec)
  const failures = spec.errors ?? {}
  const serve = handler as unknown as (parts: unknown) => Fx<unknown, unknown, unknown>

  return {
    _tag: "Contract",
    method: endpoint.method,
    path: endpoint.path,
    run: (raw) =>
      makeFx<Response, unknown, unknown>(function* () {
        const request = yield* Request
        const parts = {
          params: spec.params === undefined ? raw : yield* decoded(spec.params, "params", raw),
          query: spec.query === undefined ? searchOf(new URL(request.url)) : yield* query(spec.query),
          headers: spec.headers === undefined ? headersOf(request.headers) : yield* headers(spec.headers),
          body: spec.body === undefined ? undefined : yield* body(spec.body),
        }
        const value = yield* serve(parts)
        return spec.success === undefined ? empty(status) : reply(encoded(spec.success, value), { status })
      }),
    answer: (fx) =>
      makeFx<Response, unknown, unknown>(function* () {
        const exit = yield* captureExit(fx)
        if (exit._tag === "Err") {
          const tag = tagOf(exit.error)
          const failure = tag !== undefined && Object.hasOwn(failures, tag) ? failures[tag] : undefined
          if (failure !== undefined) return reply(encoded(failure.schema, exit.error), { status: failure.status })
        }
        return yield* replayExit(exit)
      }),
  }
}
