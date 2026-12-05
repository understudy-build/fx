---
"@understudy-build/fx": minor
---

Add `Layer.provide(layer, dependencies)`. It builds `dependencies` before `layer` and releases them after it, so a server can drain while its database is still open. `layer` sees the dependencies' services, the result provides only `layer`'s outputs, a failed dependency stops `layer` from starting, and a layer value still builds once per graph.

```ts
const ServerLive = pipe(Layer.fx(Server, listen), Layer.provide(AppLive))
```
