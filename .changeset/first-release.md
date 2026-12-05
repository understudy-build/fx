---
"@understudy-build/fx": minor
---

First release as `@understudy-build/fx`. The package was published as `@nicolastoulemont/std` up to 0.28.0; change imports from `@nicolastoulemont/std` and `@nicolastoulemont/std/<module>` to `@understudy-build/fx` and `@understudy-build/fx/<module>`. The `@nicolastoulemont/std/fastify` adapter is not part of this package. Changes since `@nicolastoulemont/std` 0.28.0:

`Schema` now builds its own two-way schemas instead of wrapping zod, valibot or other Standard Schema providers. A `Schema<T, E>` decodes an `E` wire value into a `T` and encodes it back, issues are a closed union you can match on, and the same schema produces JSON Schema 2020-12 for OpenAPI 3.1.

- Build schemas with `string`, `number`, `boolean`, `literal`, `object`, `array`, `record`, `union`, `optional`, `nullable`, `date` and `json`, then add checks, `transform`, `brand` and `meta` with `Schema.pipe`. `pick`, `omit` and `partial` derive objects.
- `Schema.decode` replaces `Schema.parse`, and `Schema.encode` validates the typed value before encoding. Both fail with `Schema.Error`, whose `issues` are `Mismatch`, `Missing`, `Unexpected`, `Check`, `Custom` or `Union`, each with a `path`. `Schema.message(issue)` describes one in English.
- `Schema.jsonSchema(schema)` describes the wire side. `Schema.coerce(schema, raw)` converts query, path and header strings into the numbers and booleans a schema expects.
- `Schema.union(...variants)` takes any schemas and dispatches on a shared literal key. `Schema.tagged(tag, fields)` and `Schema.struct(fields)` take `Schema` fields; their parse, is and expect members, `Payment.Card`-style accessors and `Schema.Union.VariantNames` are removed.
- Removed: Standard Schema input everywhere, `Schema.codec` and `Codec.json`/`Codec.discriminated`, `Schema.ProviderError`, `Schema.StructuralValueError`, `ValidationError.withContext`, and `Schema.Input`/`Output`/`SyncSchema`.
- The package ships one module per file, so bundlers drop the namespace members you do not use: decoding one object now costs about 2.3 KB gzipped instead of 7.7 KB, and importing `Option.isSome` from the root costs 48 bytes.
- A mismatch on a non-finite number reports `received: "NaN"`, `"Infinity"` or `"-Infinity"` (`Schema.Received`).
- `Brand.refined(tag, schema)` and `Multithread.fn(..., { error })` take `Schema` values. `Brand.refined` no longer exposes `inputSchema`, and its `BrandError.issues` are `Schema.Issue` values.

```ts
// Before
import { z } from "zod"
const User = z.object({ id: z.string().uuid(), age: z.number().int().optional() })
Schema.parse(User, input)
const Payment = Schema.union({ Card: z.object({ last4: z.string() }), Transfer: TransferSchema })
Payment.Card({ last4: "4242" })

// After
const User = Schema.object({
  id: Schema.pipe(Schema.string(), Schema.uuid()),
  age: Schema.optional(Schema.pipe(Schema.number(), Schema.integer())),
})
Schema.decode(User, input)
const Card = Schema.tagged("Card", { last4: Schema.string() })
const Payment = Schema.union(Card, Transfer)
Card({ last4: "4242" })
```
