# Observability

Logging and tracing live in fiber execution state rather than service requirements. Domain functions call `Log.info` or `Trace.set` without adding services to `R`; install backends once at the application edge with `Log.layer` and `Trace.layer`.

## Named operations

Pass an operation name or options object to `Fx.gen` to open a trace span, bind log fields, track elapsed timing, and emit lifecycle events around the workflow.

```ts
import { Fx, Layer, Log, Provide, Service, Trace, pipe } from "@understudy-build/fx"

type Folder = { readonly id: string; readonly teamId: string; readonly name: string }
const Folders = Service.tag<{ readonly getById: (id: string) => Fx.Fx<Folder> }>()("Folders")

const getFolder = Fx.gen<[folderId: string]>({
  operation: "folders.get",
  kind: "server",
  fields: (folderId) => ({ folderId }),
})(function* (folderId) {
  const folder = yield* (yield* Folders).getById(folderId)
  yield* Log.info("Folder read", { teamId: folder.teamId })
  return folder
})

const tracer = Trace.memory()
const AppLive = Layer.merge(
  Layer.ok(Folders, { getById: (id) => Fx.ok({ id, teamId: "team_1", name: "Recipes" }) }),
  Log.layer(Log.json({ level: "debug" })),
  Trace.layer(tracer),
)

const exit = Fx.runSync(pipe(getFolder("folder_1"), Provide.layers(AppLive)))
```

- `Fx.gen("folders.get")` is shorthand for `{ operation: "folders.get", kind: "internal" }`.
- Named operations emit two events to every installed logger:
  - `fx.operation.started` at level `debug`
  - `fx.operation.completed` at `info` (`Ok` or `Err`), `warn` (`Interrupted`), or `error` (`Defect`), including `operation.outcome`, `operation.duration_ms`, and `operation.error` / `operation.defect` / `operation.interrupted_fiber_id`.
- `Log.json()` and `Log.text()` default to `{ level: "info" }`, which skips `fx.operation.started`. Pass `{ level: "debug" }` to include start events.
- Logger exceptions are swallowed so logging never fails a workflow.

## Request-scoped fields with `Log.annotate`

Use `Log.annotate(fields)` inside request-layer construction when actor or tenant fields only become known after resolving a service (such as authentication):

```ts
import { Fx, Layer, Log, Service } from "@understudy-build/fx"

const CurrentActor = Service.tag<{ readonly userId: string }>()("CurrentActor")

const CurrentActorLive = (userId: string) =>
  Layer.fx(
    CurrentActor,
    Fx.gen(function* () {
      yield* Log.annotate({ userId })
      return { userId }
    }),
  )
```

- Operation lifecycle events snapshot fields when the operation starts, so annotate in request layers before the operation begins to include those fields on both `started` and `completed`.
- Annotations merge over earlier fields and restore when an enclosing scope (`Log.withFields`, `Provide.layers`) exits on any outcome.
- Child fibers inherit a snapshot when forked; their annotations never mutate the parent's fields.

## Tracing and custom backends

Even without `Trace.layer`, spans generate trace and span IDs so log events emitted inside them still carry `event.trace` (`{ traceId, spanId, spanName }`).

- `Trace.span("name", fx)` or `Trace.span("name", options)(fx)` wraps an existing effect. `options.parent` defaults to the current span; pass a remote `SpanContext` to continue a distributed trace, or `"none"` to start a new root trace.
- `Trace.set(attributes)` writes to the current local span only; `Trace.withAttributes(attributes)(fx)` attaches attributes inherited by every descendant span.
- `Trace.event(name, attributes)` records a span event. Every `Log.*` call inside a span also records a `log.{level}` event on that span.
- `Trace.memory()` records spans in `tracer.spans` in start order for tests.

To integrate an external tracer (such as OpenTelemetry), implement `Trace.Tracer` and install it with `Trace.layer`:

```ts
import { Layer, Trace } from "@understudy-build/fx"

const otelLikeTracer: Trace.Tracer = {
  startSpan: ({ name, kind, parent, attributes, links }) => {
    const context: Trace.SpanContext = {
      traceId: parent ? ("context" in parent ? parent.context.traceId : parent.traceId) : crypto.randomUUID(),
      spanId: crypto.randomUUID().slice(0, 16),
    }
    return {
      name,
      kind,
      context,
      attribute: (_key, _value) => {},
      event: (_eventName, _eventAttributes) => {},
      end: (_exit) => {
        void attributes
        void links
      },
    }
  },
}

const TraceLive = Trace.layer(otelLikeTracer)
```
