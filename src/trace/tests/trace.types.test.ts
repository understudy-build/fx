import { expectTypeOf, it } from "vitest"

import type { Fx } from "../../fx/index.ts"
import { Trace } from "../index.ts"

it("preserves Fx channels through Trace.span", () => {
  type User = { readonly id: string }
  type DomainError = { readonly _tag: "DomainError" }
  type Service = { readonly value: string }

  expectTypeOf(Trace.span).toMatchTypeOf<
    (name: string, program: Fx.Fx<User, DomainError, Service>) => Fx.Fx<User, DomainError, Service>
  >()
  expectTypeOf(Trace.span("test")).toMatchTypeOf<
    (program: Fx.Fx<User, DomainError, Service>) => Fx.Fx<User, DomainError, Service>
  >()
  expectTypeOf(Trace.withAttributes({ source: "test" })).toMatchTypeOf<
    (program: Fx.Fx<User, DomainError, Service>) => Fx.Fx<User, DomainError, Service>
  >()
})

it("models the parent as one field", () => {
  const remote: Trace.SpanContext = { traceId: "trace", spanId: "span" }
  expectTypeOf<Trace.SpanOptions["parent"]>().toEqualTypeOf<Trace.Span | Trace.SpanContext | "none" | undefined>()
  Trace.span("child", { parent: remote })
  Trace.span("root", { parent: "none" })
  // @ts-expect-error The root flag is replaced by parent: "none".
  Trace.span("root", { root: true })
})

it("exposes recorded spans as read-only data", () => {
  const tracer = Trace.memory()
  expectTypeOf(tracer).toMatchTypeOf<Trace.Tracer>()
  expectTypeOf(tracer.spans).toEqualTypeOf<ReadonlyArray<Trace.Recorded>>()
})
