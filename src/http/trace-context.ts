import type { SpanContext } from "../trace/trace.ts"

/** W3C Trace Context, version 00: `00-{traceId}-{spanId}-{flags}`. */
const traceparent = /^00-([0-9a-f]{32})-([0-9a-f]{16})-([0-9a-f]{2})$/u
const zeros = /^0+$/u

/** The remote parent an incoming `traceparent` names, or undefined when the header is absent or malformed. */
export function parse(header: string | null): SpanContext | undefined {
  const match = header === null ? null : traceparent.exec(header.trim())
  if (match === null) return undefined
  const [, traceId = "", spanId = "", flags = ""] = match
  if (zeros.test(traceId) || zeros.test(spanId)) return undefined
  return { traceId, spanId, traceFlags: Number.parseInt(flags, 16) }
}

/** The `traceparent` value for a span, or undefined when its ids are not W3C ids. */
export function format(context: SpanContext): string | undefined {
  const flags = (context.traceFlags ?? 1).toString(16).padStart(2, "0")
  const value = `00-${context.traceId}-${context.spanId}-${flags}`
  return parse(value) === undefined ? undefined : value
}
