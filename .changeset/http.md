---
"@understudy-build/fx": minor
---

fx now sends and serves HTTP, modeled on Effect v4's http modules. The new `@understudy-build/fx/http` entry imports nothing from `node:`, so it runs on any fetch host.

- `Client` is a client service over fetch. `Client.layer({ url, headers, retry, fetch })` resolves relative URLs, prepares headers on every attempt, retries transient failures on idempotent methods, and sends `traceparent`. `Client.json(response, schema)` fails with `StatusError` outside 2xx and `DecodeError` on a body that misses its schema; fetch failures are `TransportError`.
- `Server` serves routes as a fetch handler. The request is a service: handlers yield `Server.params`, `Server.query`, `Server.headers`, `Server.body` and `Server.text`, and return a Web `Response`. `Server.use` applies middleware such as `Provide.layers(...)`, `Server.router` matches routes and opens a server span, `Server.respond` maps every error tag to a response, and `Server.handler(app, runtime)` accepts only an app that cannot fail. `InvalidRequest`, `RouteNotFound`, `MethodNotAllowed`, `PayloadTooLarge` and `UnsupportedMediaType` answer 400, 404, 405, 413 and 415 by default. `Server.cors` answers preflights.
- `Api` shares endpoint contracts. `Api.implement` serves one, `Api.call` calls it and decodes listed errors back into the same tagged errors, and `Api.openapi` builds an OpenAPI 3.1 document.
- `@understudy-build/fx/http/node` adds `Node.serve(app, { port, host, drain })`, a layer that listens with `node:http` and drains on `runtime.close()`.

```ts
const ServerLive = pipe(Node.serve(app, { port: 4000, drain: "10 seconds" }), Layer.provide(AppLive))
const opened = await Runtime.open(ServerLive)
```
