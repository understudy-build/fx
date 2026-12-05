import { TaggedError } from "../data/data.ts"

/** fetch rejected: DNS, a reset connection, an invalid URL, or CORS. */
export class TransportError extends TaggedError("TransportError")<{
  readonly method: string
  readonly url: string
  readonly cause: unknown
}> {}

/** A body reader saw a status outside 2xx. The response body is still unread. */
export class StatusError extends TaggedError("StatusError")<{
  readonly method: string
  readonly url: string
  readonly status: number
  readonly response: Response
}> {}

/** The body is not JSON, or it fails its schema. */
export class DecodeError extends TaggedError("DecodeError")<{
  readonly method: string
  readonly url: string
  readonly status: number
  readonly cause: unknown
}> {}
