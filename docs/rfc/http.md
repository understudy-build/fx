# fx/http modeled on Effect v4

## Summary

This proposes an HTTP module for `@understudy-build/fx` that follows Effect v4's `unstable/http` and `unstable/httpapi` design, adapted to `Fx` and to a library without a Stream type. It has three tiers that each ship on their own:

1. `Client`: a client service with a fetch layer, typed transport, status and decode errors, transient retry, and trace propagation.
2. `Server`: the request as a service, decoders you yield, route values, plain `Fx -> Fx` middleware, exhaustive error mapping at the edge, a fetch handler, and a Node server layer owned by the runtime. It adds one combinator to fx core, `Layer.provide`, so the server builds after the app's services and releases before them.
3. `Api`: endpoint contracts that one module shares between the server, a derived client and an OpenAPI document.

It is one of two designs considered. The other, a route factory with a per-route error registry and WebSockets, is compared at the end, with the parts both designs share.

Source read: Effect `main` at 4.0.0-rc.115 (`~/Code/effect`, 2026-09-12), `packages/effect/src/unstable/http`, `unstable/httpapi`, `packages/platform/node/src`.

## Evidence

Home Planner's web client, `packages/data-layer/src/generated/client.ts`:

- builds URLs from OpenAPI path strings with a regex,
- calls `res.json()` and casts it to the generated type (`as FetcherResponse<paths[Path][Method]>`), so a response that drifts from the schema reaches the cache undecoded,
- depends on `openapi-typescript` output generated from the server's OpenAPI document.

A client that decodes with the schemas the server encodes with removes both the cast and the codegen step. Neither fx before this proposal nor the route-factory design has a client.

## How Effect v4 is built

- `HttpClient` is a service (`HttpClient.ts:150`) whose `execute` is `postprocess(preprocess(request))` (`:583`). `postprocess` receives the effect that produced the request, so `retry` re-runs request preparation such as a token refresh on each attempt (`:313`). `make(f)` wraps a transport with URL resolution, a span, `traceparent` and `b3` injection, and interruption mapped to `AbortController.abort()` (`:628`).
- `retryTransient` retries transport errors and statuses 408, 429, 500, 502, 503 and 504 (`HttpClient.ts:1789`).
- Client errors are one `HttpClientError` tag with a `reason`: `TransportError`, `EncodeError`, `InvalidUrlError`, `StatusCodeError`, `DecodeError`, `EmptyBodyError` (`HttpClientError.ts:34`).
- Effect owns its `HttpServerRequest`, `HttpServerResponse`, `Headers`, `UrlParams`, `Cookies` and `HttpBody` types. `HttpBody` has a `Stream` variant, and the request body, multipart parsing and the Node write path run on `Stream`, `Channel` and `Sink`.
- On the server the current request is a service (`HttpServerRequest.ts:112`). Decoders such as `schemaBodyJson(schema)` are effects that require it.
- `HttpServer.serve(app)` takes `Effect<HttpServerResponse, E, R>`, removes the request from `R` and adds `Scope` (`HttpServer.ts:39`). Started as a layer, the server lives as long as its scope. The Node adapter forks one fiber per request inside the server scope and interrupts it when the client disconnects.
- `HttpRouter` is a service that layers write routes into. Route middleware is typed with phantom markers in `R` (`Request<"Requires", T>`, `HttpRouter.ts:767`), so `Layer.provide(routes, Auth.layer)` removes what the middleware provides.
- A typed error picks its own response through the `Respondable` protocol (`HttpServerRespondable.ts:25`). Unhandled errors answer an empty 500 and go to the error reporters.
- `HttpRouter.toWebHandler(layer)` returns `(Request) => Promise<Response>` for Bun, Deno and Workers without Node.
- `HttpApi` declares endpoints with `params`, `query`, `headers`, `payload`, `success` and `error` schemas, with statuses as schema annotations. The same values build the server, a derived client (`HttpApiClient.make`) and OpenAPI.

## What carries over

| Effect v4                                    | This proposal                                                         | Why                                                                                           |
| -------------------------------------------- | --------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| `HttpClient` service and fetch layer         | `Client.Tag` and `Client.layer`                                       | Same seam: workflows depend on a tag, tests swap the transport                                |
| Retry re-runs request preparation            | `retry` wraps `headers` and the fetch                                 | A retried request gets a fresh token                                                          |
| `retryTransient` status set                  | Same set, idempotent methods only                                     | fx's README already warns against retrying writes                                             |
| `HttpServerRequest` as a service             | `Server.Request`                                                      | Request layers and decoders read it without threading it through arguments                    |
| `serve(app)` as a scoped layer               | `Node.serve(app)` as a layer, given its services with `Layer.provide` | The runtime owns the listener, so `runtime.close()` is the one shutdown path                  |
| `toWebHandler`                               | `Server.handler(app, runtime)`                                        | One fetch handler for Bun, Deno, Workers and tests                                            |
| `HttpMiddleware` as `Effect -> Effect`       | Middleware as `Fx -> Fx`                                              | `Provide.layers(...)` already has this shape, so a request layer is a middleware              |
| `Respondable`                                | Only for built-in failures                                            | Built-ins answer 404, 405, 400, 413 and 415 without app code; domain errors stay free of HTTP |
| Server span with incoming trace context      | Same, W3C `traceparent` only                                          | Continues traces from the web client and other services                                       |
| `HttpApi` endpoints, derived client, OpenAPI | `Api.get`/`post`/..., `Api.call`, `Api.openapi`                       | Replaces the cast and the codegen in the evidence                                             |

## What stays out

- Effect's request, response, header, body, URL params and cookie types. They exist for `Stream` bodies and a Node fast path. fx uses Web `Request`, `Response` and `Headers`, which every target host already speaks. Node pays one conversion per request, as it does in the route-factory design.
- The `preprocess`/`postprocess` algebra and `transform`, `catch*`, `tap*`, `filterOrFail` combinators. Generator code does these. The one insight kept is that retry covers request preparation.
- The router built from layers and its phantom requirement markers. Effect needs the markers because routes register inside layer construction. With route values, `Provide.layers` typing removes provided services already.
- `Respondable` on domain errors. A domain error that knows its HTTP status ties the domain to one transport.
- Pre-response handlers kept in a `WeakMap` keyed on the request. CORS wraps the app after error mapping, so it sees every response, including failures.
- Multipart, static files, ETags, compression, SSE and streamed bodies, cookie helpers, `followRedirects` (fetch follows redirects), `withCookiesRef` and the rate limiter. No consumer needs them yet.
- WebSockets. Effect's sockets run on `Channel`. See the comparison with the route-factory design.

## Design

### Entries

- `@understudy-build/fx/http` exports `Client`, `Server` and `Api`. It imports nothing from `node:`, so the web client and Workers can import it.
- `@understudy-build/fx/http/node` exports `Node`.

### Client

```ts
type Client = { readonly execute: (request: Request) => Fx<Response, TransportError> }
const Tag = Service.tag<Client>()("@understudy-build/fx/http/Client")
type Key = Service.Key<typeof Tag>
```

`Client.layer(options)` provides the tag:

```ts
const ApiClient = Client.layer({
  url: "https://api.planner.app",
  headers: () =>
    Fx.gen(function* () {
      const session = yield* Session
      return { authorization: `Bearer ${yield* session.token()}` }
    }),
  retry: Schedule.exponential({ retries: 3, baseDelay: Duration.millis(200), maxDelay: "2 seconds" }),
})
// Layer<Client.Key, never, "Session">
```

- `url` resolves relative request URLs.
- `headers` runs on every attempt and merges over the request's own headers. Its services come from the graph that builds the layer, such as through `Layer.provide`, or from the fiber that sends the request, so the layer requires them. It has `E = never`: a session that cannot produce a token is mapped by the app before it reaches the client.
- `retry` retries `TransportError` and statuses 408, 429, 500, 502, 503 and 504 for `GET`, `HEAD`, `OPTIONS`, `PUT` and `DELETE`. Pass `{ schedule, methods }` to retry other methods. After the last attempt the caller gets the last response or the last `TransportError`.
- `fetch` replaces `globalThis.fetch`. `Server.handler(app, runtime)` has the same signature, so a test can run the client against the real server in-process.

Calls and body readers:

```ts
const pollStatus = Fx.gen(function* (id: JobId) {
  const response = yield* Client.get(`/jobs/${id}`)
  return yield* Client.json(response, Status)
})
// Fx<Status, TransportError | StatusError | DecodeError, Client.Key>
```

- `Client.get`, `post`, `put`, `patch` and `delete` take `(url, init?)`. `init` is a `RequestInit` without `signal`, plus `json` and an optional `schema`: `Client.post("/folders", { json: input, schema: CreateFolder })` encodes the body and sets `content-type`. A value the schema rejects is a defect, because the type already admitted it. `Client.execute(request)` sends a prepared `Request`.
- `Client.json(response, schema)` fails with `StatusError` on a non-2xx status and with `DecodeError` on malformed JSON or a schema mismatch. `Client.text(response)` follows the same status rule. A caller that handles a status itself checks `response.status` first.
- Interrupting the fiber aborts the request, including while a body reader runs. The client keeps each response's `AbortController` in a module `WeakMap`, as Effect does.

Errors are separate tagged errors, not one tag with a `reason`, so `Data.match` lists them and `Fx.retry` can wrap only the effect whose failures are worth retrying:

| Tag              | Raised when                                  | Fields                                |
| ---------------- | -------------------------------------------- | ------------------------------------- |
| `TransportError` | fetch rejects: DNS, reset, invalid URL, CORS | `method`, `url`, `cause`              |
| `StatusError`    | a body reader sees a non-2xx status          | `method`, `url`, `status`, `response` |
| `DecodeError`    | the body is not JSON or fails its schema     | `method`, `url`, `status`, `cause`    |

Tracing: each request opens a `client` span named `HTTP {method}` with `http.request.method`, `url.full` without its query string, `server.address` and `http.response.status_code`, and sends `traceparent`. Effect records the full URL. Dropping the query keeps tokens in query strings out of trace backends.

### Server

`Server.Request` is a service tag whose value is the Web `Request`. Decoders read it:

| Decoder                          | Returns          | Fails with                                                  |
| -------------------------------- | ---------------- | ----------------------------------------------------------- |
| `Server.params(schema, raw)`     | decoded params   | `InvalidRequest` with `part: "params"`                      |
| `Server.query(schema)`           | decoded query    | `InvalidRequest` with `part: "query"`                       |
| `Server.headers(schema)`         | decoded headers  | `InvalidRequest` with `part: "headers"`                     |
| `Server.body(schema, { limit })` | decoded JSON     | `InvalidRequest`, `PayloadTooLarge`, `UnsupportedMediaType` |
| `Server.text({ limit })`         | the body as text | `PayloadTooLarge`                                           |

- Params, query and headers go through `Schema.coerce` before `decode`. A repeated query key becomes an array.
- `body` requires `content-type: application/json` and defaults to a 1 MiB limit.
- The body is read once per request and kept, so a middleware can verify a webhook signature with `Server.text()` and the handler can still call `Server.body(schema)`.
- Each decoder requires `Server.Request`, so its type names where it can run.

Routes are values:

```ts
const FolderParams = Schema.object({ folderId: FolderId })

const getFolder = Server.get("/:folderId", (params) =>
  Fx.gen(function* () {
    const { folderId } = yield* Server.params(FolderParams, params)
    return Server.json(yield* readFolder(folderId), { schema: Folder })
  }),
)

const createFolder = Server.post("/", () =>
  Fx.gen(function* () {
    const input = yield* Server.body(CreateFolder)
    return Server.json(yield* createFolderFor(input), { schema: Folder, status: 201 })
  }),
)
```

- `Server.get`, `post`, `put`, `patch` and `delete` take `(path, handler)` and return `Route<E, R>`. The handler receives the raw params, typed from the template: `"/:folderId"` gives `{ readonly folderId: string }`. `Server.params` rejects a schema whose keys differ from the template's.
- `Server.json(value, { schema, status, headers })`, `Server.text`, `Server.empty(status)` and `Server.redirect(url, status?)` return Web `Response` values. Without `schema`, `json` accepts only JSON-shaped values. A value its schema rejects is a defect.
- `Server.prefix(prefix, routes)` returns the routes under a static prefix. A `"/"` route matches the prefix with and without a trailing slash. It rejects `Api` routes, whose paths the contract owns (see Api).

Middleware is any function from an app to an app. `Provide.layers` returns one, so a request layer needs no new concept:

```ts
const CurrentActorLive = Layer.fx(
  CurrentActor,
  Fx.gen(function* () {
    const request = yield* Server.Request
    return { userId: yield* authenticate(request) } // may fail with Unauthenticated
  }),
)
const authenticated = Provide.layers(CurrentActorLive)
```

`Server.use(middleware, routes)` wraps each route's handler. The provided services leave each route's `R`, and `Unauthenticated` and `Server.Request` join it, through `Provide`'s own types.

`Server.router(routes)` compiles routes, and arrays of routes, into an app:

```ts
const app = pipe(
  Server.router([Server.prefix("/api/v1/folders", Server.use(authenticated, [getFolder, createFolder])), webhooks]),
  Server.respond({
    FolderNotFound: () => Server.json({ message: "Folder not found" }, { status: 404 }),
    NotAMember: () => Server.json({ message: "Forbidden" }, { status: 403 }),
    Unauthenticated: () => Server.empty(401),
    DatabaseFailed: () => Server.json({ message: "Internal server error" }, { status: 500 }),
  }),
  Server.cors({ origin: ["https://planner.app"] }),
)
// Fx<Response, never, Server.Key | "Folders" | "Teams" | ...>
```

- The router's type is `Fx<Response, E | RouteNotFound | MethodNotAllowed, Server.Key | R>`, with `E` and `R` the union of its routes'.
- Matching: a static segment beats a param segment in either declaration order. `HEAD` runs the `GET` route and drops the body. Two routes with the same method and template throw when the router builds.
- The router opens a `server` span named `{method} {template}`, continues the trace from an incoming `traceparent`, and adds `route` to log fields.
- `Server.respond(handlers)` maps every error tag in `E` to a `Response` and returns an app with `E = never`. A handler is required for each tag, except for errors that carry a default response. The built-in failures do: `RouteNotFound` 404, `MethodNotAllowed` 405 with `Allow`, `InvalidRequest` 400 with `part` and `issues`, `PayloadTooLarge` 413, `UnsupportedMediaType` 415. An entry for a built-in replaces its default.
- `Server.cors(options)` answers preflight requests with 204 without running the app and adds `access-control-*` headers to every other response. It wraps the app after `respond`, so failures carry the headers too.

### Running

`Server.handler(app, runtime)` returns `(request: Request) => Promise<Response>`:

- It accepts only `Fx<Response, never, Server.Key | R>` with a `Runtime<R>`. A remaining error fails to compile with a message naming `Server.respond`. A missing service fails to compile at this call.
- Each request runs on its own root fiber. `request.signal` aborting interrupts it.
- A defect answers 500 with `{ message: "Internal server error" }` and writes `Log.error` with the request id. A run interrupted by shutdown answers 503 with `connection: close`.
- It reads `x-request-id` when it matches `^[A-Za-z0-9._-]{1,128}$`, otherwise it generates one, and echoes it on the response.
- It writes one `http.request.completed` info line with `method`, `route`, `status`, `durationMs` and `requestId`.

Tests call it with `new Request(...)` and assert on the `Response`.

`AppLive` holds the services that live as long as the process. Request-scoped services stay out of it: `CurrentActorLive` builds per request through `Server.use(authenticated, ...)`, and `Server.Request` comes from `Server.handler` or `Node.serve`.

```ts
const DbLive = Layer.fx(
  Db,
  Fx.acquireRelease(connect, (db) => Fx.promise(() => db.end())),
)

const FoldersLive = Layer.fx(
  Folders,
  Fx.gen(function* () {
    const db = yield* Db
    return { getById: (folderId: FolderId) => getFolderById(db, folderId) }
  }),
)

const TeamsLive = Layer.fx(
  Teams,
  Fx.gen(function* () {
    const db = yield* Db
    return { isMember: (userId: UserId, teamId: TeamId) => isMember(db, userId, teamId) }
  }),
)

// What `authenticate` needs, such as a Clerk client.
const AuthLive = Layer.ok(Auth, { verify: verifyClerkToken })

const AppLive = Layer.merge(DbLive, FoldersLive, TeamsLive, AuthLive, Log.layer(Log.json()))
// Layer<"Db" | "Folders" | "Teams" | "Auth">
```

The app above needs `Server.Key | "Folders" | "Teams" | "Auth"`: `readFolder` needs `CurrentActor | "Folders" | "Teams"`, and `Server.use(authenticated, ...)` swaps `CurrentActor` for `Server.Key | "Auth"`.

`Node.serve(app, { port, host, drain })` is a layer, as in Effect. `Layer.provide` gives it `AppLive`:

```ts
const ServerLive = pipe(Node.serve(app, { port: 4000, drain: "10 seconds" }), Layer.provide(AppLive))
// Layer<Node.Key>

const opened = await Runtime.open(ServerLive)
if (opened._tag !== "Ok") throw new Error("Startup failed", { cause: opened })
process.once("SIGTERM", () => void opened.value.close())
```

- `Node.serve(app)` is `Layer<Node.Key, never, Exclude<R, Server.Key>>`, here `"Folders" | "Teams" | "Auth"`. It provides `Node.Address` with the bound `port` and `host`. `port: 0` lets the OS pick.
- Acquire listens. A failed listen fails the layer, so `Runtime.open` returns `Err` and releases what it built.
- Release stops accepting, waits up to `drain` for in-flight requests, interrupts the rest, then closes the listener. `runtime.close()` therefore shuts the server down. Call it without its own `drain`: request fibers belong to the server layer, not to the runtime, so the server's `drain` is the one that bounds them.
- Request fibers inherit the services of the layer's graph. It streams the body within its limit and interrupts a request when its client disconnects.

`Layer.merge(AppLive, Node.serve(app))` type-checks too, but it is wrong. `merge` builds its members in argument order, and `Node.serve` knows the app's services only as a type, so it cannot yield them to build them first. With `Node.serve` first, it listens before `Db` exists and its request fibers capture a context without `Folders`. Release runs in reverse build order, so `Db` would also close before the server drains. `Layer.provide` makes the order part of the value.

### Layer.provide

`Node.serve` is the first layer that must build after a whole graph and release before it. fx's `Layer` has `ok`, `err`, `fx` and `merge`, and none of them can express that, so this adds one combinator to `fx/layer`:

```ts
Layer.provide(layer, dependencies)
pipe(layer, Layer.provide(dependencies))
// Layer<ROut, E | E2, Exclude<RIn, ROut2> | RIn2>
```

- `dependencies` builds to completion before `layer`'s builder starts, and `layer` sees its services.
- `layer` releases before `dependencies`, on success, failure and interruption.
- The result provides only `layer`'s outputs, as Effect's `Layer.provide` does. A process that also runs jobs against `Db` merges the jobs layer into `dependencies`.
- A failure in `dependencies` fails the result before `layer` starts, and releases what `dependencies` built.
- One layer value still builds once per graph, so `AppLive` provided to two layers in one graph builds once.

### Api

Endpoint contracts live in a module that the server and the web client both import:

```ts
export const getFolder = Api.get("/api/v1/folders/:folderId", {
  params: FolderParams,
  success: Folder,
  errors: {
    FolderNotFound: { status: 404, schema: FolderNotFoundSchema },
    NotAMember: { status: 403, schema: NotAMemberSchema },
  },
})
```

- `params`, `query`, `headers` and `body` are request schemas. `success` is the 2xx body schema, 200 unless `status` says otherwise. `errors` maps tags to a status and a schema.
- `Api.implement(endpoint, handler)` returns an `Api.Route<E, R, Listed>`, a route variant that keeps the contract's listed tags. The handler receives the decoded parts, `({ params, query, headers, body }) => Fx<Type<success>, E, R>`. Listed errors encode with their status and schema. The rest of `E`, plus `InvalidRequest`, stays on the route for `Server.respond`.
- `Api.call(endpoint, parts)` is `Fx<Type<success>, ListedErrors | TransportError | StatusError | DecodeError, Client.Key>`. It encodes the parts with the same schemas and decodes the response by status: a listed status decodes back into its tagged error, and an unlisted one fails with `StatusError`.
- `Api.openapi(endpoints, { info, servers })` builds an OpenAPI 3.1 document from the wire side of each schema through `Schema.jsonSchema`.

In Home Planner, `data-layer` would call `Api.call` with the same contracts and drop `openapi-typescript` and the generated fetcher. `/docs/json` would still serve `Api.openapi`.

Routes built with `Server.get` stay out of OpenAPI, as Effect's router routes stay out of `HttpApi` documents. Raw routes, such as the svix webhook or the docs page, use the router directly.

Both kinds of route meet in `Server.router`:

```ts
const getFolderRoute = Api.implement(getFolder, ({ params }) => readFolder(params.folderId))

const app = pipe(
  Server.router([
    Server.prefix("/hooks", [svix]), // Server routes only
    Server.use(authenticated, [getFolderRoute, createFolderRoute]),
  ]),
  Server.respond({ Unauthenticated: () => Server.empty(401), DatabaseFailed: () => Server.empty(500) }),
)
```

Contract paths are complete, because `Api.call` sends requests to them:

- `Server.prefix` accepts only routes built with `Server.get`, `post`, `put`, `patch` and `delete`. Passing an `Api.Route` is a type error, and the router throws on it at build for untyped callers. A prefix there would answer on a path the contract and its OpenAPI entry do not have.
- A shared prefix belongs in the contract module, as a constant the paths interpolate.

Middleware runs inside the contract's encoding:

- `Server.use` on an `Api.Route` wraps the handler, not the encoder. A listed error that middleware raises, such as `Unauthenticated` listed at 401, encodes through the contract's schema, so `Api.call` decodes it back into `Unauthenticated`.
- An error the contract does not list goes to `Server.respond` whether the handler or the middleware raised it.

Listed errors are checked in both directions:

- A tag the route can raise and the contract does not list stays in `E`, so `Server.respond` must map it. Its client sees `StatusError`.
- A tag the contract lists and neither the handler nor its middleware can raise is a type error at `Server.router`, the first point where the route's middleware is known. The message names the endpoint and the tag: `Contract GET /api/v1/folders/:folderId lists errors no handler or middleware raises: NotAMember`. Such an entry would document an answer the server never gives.
- `Server.router` then removes each route's listed tags from the app's `E`, since the route already answered them.

## Compared with a route-factory design

| Concern                   | Route factory                                                            | This proposal                                                                            |
| ------------------------- | ------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------- |
| Error to response         | Registry on `Http.routes`, checked against each route in both directions | `Server.respond` once at the edge, exhaustive over the app's `E`                         |
| Request parts             | Route options hold schemas; the handler receives decoded parts           | Decoders yielded inside the handler; `Api` holds schemas when docs or a client need them |
| Request services          | `.provide(({ request }) => layer)` on the factory                        | `Server.use(Provide.layers(...), routes)`                                                |
| Lifecycle                 | `serve(app, { runtime })` owns and closes the runtime                    | `Node.serve` is a layer that the runtime owns, given `AppLive` with `Layer.provide`      |
| OpenAPI                   | Every route                                                              | `Api` endpoints only                                                                     |
| Client                    | None                                                                     | `Client` and `Api.call`                                                                  |
| Incoming trace context    | Not read                                                                 | `traceparent` parents the server span                                                    |
| WebSockets, rooms, broker | Yes                                                                      | Deferred                                                                                 |

What this design gives up: the route factory rejects a route whose errors lack a mapping at the route's own line. Here the check sits at `Server.respond`, one place per app, and its message names the missing tag but not the route that raised it. The reverse check, a listed error nobody raises, exists only for `Api` routes, at `Server.router`.

Both designs share the wire rules (query arrays, header joining, `set-cookie` as an array), router matching rules, `cors`, the OpenAPI conversion, the Node body-limit streaming and disconnect handling, and request ids.

## Decisions

The implementation settled the open questions:

1. `Node.serve` captures the runtime state when its builder runs and starts each request with the same internal `runRoot` that `Runtime` uses. No new primitive was needed. `Layer.provide` guarantees the captured services are complete.
2. `Schema.error(ErrorClass, fields)` ships in `fx/schema`. Its wire form is `{ _tag, ...fields }` and decoding builds an instance.
3. `Server.params(schema, raw)` stays. Routes without a params schema receive the raw strings typed from the template.
4. WebSockets stay out of the first version. `teams` stays on PartyKit until a socket design lands.

## Implementation notes

Where the code differs from the design above:

- `Client.Client["execute"]` takes `(input, init)` as fetch does, not a prepared `Request`: a relative URL cannot build a `Request` before the base URL resolves it.
- `Client.json` and `Client.text` also fail with `TransportError`, because a body can fail to arrive after the status.
- There is no `Server.text` response constructor: `Server.text()` is the body decoder, and a handler returns `new Response(text)` for a text body.
- `Server.respond` keys the optional built-in entries on the five built-in tags, not on an error's `[Server.response]` method. `Fx.gen` reports a yielded `Data.TaggedError` subclass as the base tagged-error type, which drops methods the subclass adds.
- `Server.use` keeps each route's own channels, minus what the middleware handles or provides, plus what it adds. Giving every route the union of the list made a contract route inherit another's listed errors, so `Server.respond` demanded entries that route could never raise.
- `Node.serve` fails its layer with `Node.ListenError`.
- `Node.serve` attaches the Node request body on first read, so a body the app never reads drains and the keep-alive connection stays usable. It sets the path on a fixed origin, so a target such as `//evil/row` routes by its path. Once shutdown starts, a request on a kept-alive socket answers 503 before any fiber starts.
- `Server.router` walks the param branch when a static segment only has other methods, so `POST /users/me` does not hide `GET /users/:id`.
- `Server.respond` refuses errors without a literal `_tag`, since no handler could be keyed on them.
- `Api.call` refuses a path param that is empty, `.` or `..` with `TransportError`, because the URL parser would resolve it to another route. A listed status whose body matches no listed schema, as when a built-in failure shares it, fails with `StatusError`.
- `Api` endpoints without `success` answer 204. `Api.get` and `Api.delete` take no `body`. Listed errors need a 4xx or 5xx status. `Api.call` decodes any 2xx through `success`, and tries listed errors that share a status in declaration order.

## Delivery

Each slice ships and is checked before the next:

1. `Client`: tag, `layer`, calls, readers, errors, retry, tracing. Tests stub `fetch` at the wire and assert on the decoded value or the tagged error.
2. `Server` core: `Request`, decoders, responses, routes, `use`, `router`, `respond`, `cors`, `handler`. Tests go through `Server.handler` with `new Request(...)`.
3. `Layer.provide` in `fx/layer`. Tests observe build and release order through finalizers, and that a dependency failure stops `layer` from starting.
4. `Node.serve`. Tests listen on port 0, check that an in-flight request still reaches `Db` during `drain`, and close the runtime.
5. `Api`: contracts, `implement`, `call`, `openapi`, with `Schema.error`. Type tests cover `Server.prefix` rejecting an `Api.Route` and the unraisable-error message at `Server.router`. A seam test checks that `Unauthenticated` raised by middleware and listed in a contract reaches `Api.call` as `Unauthenticated`. Validate it by porting Home Planner's folder routes and the matching `data-layer` calls.
