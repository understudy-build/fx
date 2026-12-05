import { TaggedError } from "../data/data.ts"
import type { SchemaError } from "../schema/schema.error.ts"
import { reply } from "./server.response.ts"

/** Errors that carry a default response. `Server.respond` may override it but does not require an entry. */
export const response: unique symbol = Symbol.for("@understudy-build/fx/http/response")
export type Answered = { readonly [response]: () => Response }

export type Part = "params" | "query" | "headers" | "body"

/** A request part does not decode with its schema, or its JSON is malformed. Answers 400. */
export class InvalidRequest extends TaggedError("InvalidRequest")<{
  readonly part: Part
  readonly cause: SchemaError
}> {
  [response](): Response {
    return reply({ message: "Invalid request", part: this.part, issues: this.cause.issues }, { status: 400 })
  }
}

/** No route template matches the path. Answers 404. */
export class RouteNotFound extends TaggedError("RouteNotFound")<{
  readonly method: string
  readonly path: string
}> {
  [response](): Response {
    return reply({ message: "Route not found" }, { status: 404 })
  }
}

/** A route template matches the path, but not the method. Answers 405 with `Allow`. */
export class MethodNotAllowed extends TaggedError("MethodNotAllowed")<{
  readonly method: string
  readonly path: string
  readonly allowed: ReadonlyArray<string>
}> {
  [response](): Response {
    return reply({ message: "Method not allowed" }, { status: 405, headers: { allow: this.allowed.join(", ") } })
  }
}

/** The body exceeds its byte limit. Answers 413. */
export class PayloadTooLarge extends TaggedError("PayloadTooLarge")<{ readonly limit: number }> {
  [response](): Response {
    return reply({ message: "Payload too large" }, { status: 413 })
  }
}

/** A JSON body arrived with another content type; empty when the request sent none. Answers 415. */
export class UnsupportedMediaType extends TaggedError("UnsupportedMediaType")<{ readonly contentType: string }> {
  [response](): Response {
    return reply({ message: "Unsupported media type" }, { status: 415 })
  }
}
