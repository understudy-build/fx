# Schemas, brands, and data values

`Schema<T, E>` decodes untrusted wire values `E` into typed domain values `T` and encodes `T` back to `E`. Validation is synchronous and pure: `Schema.decode` and `Schema.encode` return `Result<Value, Schema.Error>`, which can be yielded directly in `Fx.gen`. Schemas implement [Standard Schema](https://standardschema.dev/).

## Decode and coerce at boundaries

Every schema function takes the schema first and returns a reusable function when the value is omitted (`Schema.decode(Page)`).

```ts
import { Result, Schema } from "@understudy-build/fx"

const Page = Schema.object({
  limit: Schema.optional(Schema.pipe(Schema.number(), Schema.integer(), Schema.min(1), Schema.max(100)), {
    default: () => 20,
  }),
  tags: Schema.optional(Schema.array(Schema.string())),
})

const url = new URL("https://example.com/products?limit=25&tags=sale")
const coerced = Schema.coerce(Page, Object.fromEntries(url.searchParams))

const decoded = Schema.decode(Page, coerced)
// => Ok({ limit: 25, tags: ["sale"] })

const response = Result.match(decoded, {
  Ok: ({ limit, tags }) => Response.json({ limit, tags }),
  Err: (error) => Response.json({ issues: error.issues }, { status: 400 }),
})
```

### Key defaults and gotchas

- `Schema.object` strips unknown keys by default; pass `{ unknown: "reject" }` to report `Unexpected` issues. `Schema.encode` always strips unknown keys.
- `Schema.optional` allows an absent key, not `undefined`. `Schema.partial` drops defaults so omitted fields on patch payloads stay absent instead of resetting.
- `Schema.number()` accepts finite numbers only (`NaN` and `±Infinity` fail).
- `Schema.record(key, value)` skips `__proto__`, `prototype`, and `constructor`. Branded or literal keys produce a `Partial<Record<...>>` because a record never proves every key is present.
- `Schema.date()` decodes RFC 3339 date-time strings to `Date` and encodes with `toISOString()`.
- `Schema.json(inner)` decodes JSON text (for example `localStorage` entries) through `inner`, reporting `Check { check: "json" }` on invalid JSON.
- Checks and transforms must not throw. A throw is treated as a bug and rethrown instead of converted into a `Schema.Error`.

### Coercion rules

`Schema.coerce(schema, raw)` never fails; it converts string-encoded inputs (query strings, params, headers) before `Schema.decode` validates them:

- Strings convert to numbers or booleans only when the schema accepts that kind and does not accept `string` (in `string | number`, `"3"` stays a string).
- Numbers follow JSON number syntax (`""`, `" 1"`, `"01"`, and `"0x10"` stay strings so `decode` reports them).
- Booleans accept only `"true"` and `"false"`.
- A single value wraps in an array when the schema expects an array (for repeated query parameters).

### Structured issues

`Schema.Error` (`_tag: "SchemaError"`) collects every issue with its `path` and never stores the rejected input value, making `error.issues` safe to log or return in a `400` response.

| `_tag`       | When it occurs                                                        |
| ------------ | --------------------------------------------------------------------- |
| `Mismatch`   | Wrong kind or disallowed literal (`expected`, `literals`, `received`) |
| `Missing`    | Required object key is absent                                         |
| `Unexpected` | Undeclared key with `{ unknown: "reject" }`                           |
| `Check`      | Built-in check failed (`check` name and `params` bounds)              |
| `Custom`     | `Schema.check(name, predicate)` returned `false`                      |
| `Union`      | No union variant matched (`variants` lists each variant's issues)     |

`Schema.message(issue)` formats an issue in English; match on `issue._tag` for custom wording or localization.

## Two-way transforms and encoding

Steps in `Schema.pipe(base, ...steps)` run forward on `decode` and in reverse on `encode`. Transform functions must be total: place fallible checks before the transform. `Schema.encode` validates the typed value before converting so values built with unsafe casts cannot cross the wire.

```ts
import { Schema } from "@understudy-build/fx"

const Cents = Schema.pipe(
  Schema.number(),
  Schema.min(0),
  Schema.transform({
    decode: (euros) => Math.round(euros * 100),
    encode: (cents) => cents / 100,
  }),
)

const decoded = Schema.decode(Cents, 12.5) // => Ok(1250)
const encoded = Schema.encode(Cents, 1250) // => Ok(12.5)
```

## Unions, structural values, and wire errors

```ts
import { Data, Result, Schema } from "@understudy-build/fx"

const Card = Schema.tagged("Card", { last4: Schema.pipe(Schema.string(), Schema.length(4)) })
const Transfer = Schema.tagged("Transfer", { reference: Schema.string() })
const Payment = Schema.union(Card, Transfer)

const label = Result.map(Schema.decode(Payment, { _tag: "Card", last4: "4242" }), (payment) =>
  Data.match(payment, {
    Card: ({ last4 }) => `Card ending in ${last4}`,
    Transfer: ({ reference }) => `Transfer ${reference}`,
  }),
)

const Filters = Schema.struct({
  query: Schema.string(),
  page: Schema.pipe(Schema.number(), Schema.integer(), Schema.min(1)),
})
type Filters = Schema.Type<typeof Filters>

const changed = (prev: Filters, raw: unknown) => Result.map(Schema.decode(Filters, raw), (next) => !prev.equals(next))

class FolderNotFound extends Data.TaggedError("FolderNotFound")<{ readonly folderId: string }> {}
const FolderNotFoundSchema = Schema.error(FolderNotFound, { folderId: Schema.string() })
```

- `Schema.union` dispatches on a shared literal key (such as `_tag`) when every variant has one; otherwise it tries variants in order and picks the first match.
- `Schema.tagged` and `Schema.struct` decode to frozen values with structural `equals` and `hash`, and can be called directly as validating constructors returning `Result<Value, Schema.Error>` (`Card({ last4: "4242" })`). Their fields must decode to structural values (primitives, arrays, plain records), so non-structural fields like `Schema.date()` fail to typecheck.
- `Schema.error(ErrorClass, fields)` maps between `{ _tag, ...fields }` on the wire and `ErrorClass` instances in memory so decoded errors can be yielded in `Fx.gen` and matched by `_tag`.

## Guards and JSON Schema

- `Schema.is(schema, value)` and `Schema.refine(schema)` (for higher-order APIs like `items.filter(Schema.refine(schema))`) validate in place without running transforms. Both reject schemas whose decoded and encoded types differ at compile time.
- `Schema.jsonSchema(schema)` emits JSON Schema 2020-12 (OpenAPI 3.1) for the wire (`Encoded`) side:
  - Built-in checks emit JSON Schema keywords up to the first `Schema.transform`; checks after a transform describe decoded values and are omitted.
  - `Schema.meta({ title, description, examples })` attaches metadata (`examples` applies only before transforms).
  - `Schema.optional(s, { default })` encodes the default value to document its wire form.
  - `Schema.undefined()` emits `{ not: {} }`; `Schema.record` with a constrained string key emits `propertyNames`.

## Brands and Data

Use brands when distinct domain values share a runtime representation (such as `UserId` vs `FolderId`). Brands carry zero runtime wrapper.

```ts
import { Brand, Data, Schema } from "@understudy-build/fx"

const InvoiceId = Brand.nominal("InvoiceId")<string>()
type InvoiceId = Brand.Infer<typeof InvoiceId>
const fromDb = (id: string): InvoiceId => InvoiceId.unsafeMake(id)

const Email = Brand.refined("Email", Schema.pipe(Schema.string(), Schema.email()))
type Email = Brand.Infer<typeof Email>
const parsed = Email.parse("ada@example.com") // => Result<Email, Brand.BrandError>

const User = Data.tagged("User")<{ readonly id: string; readonly name: string }>()
const ada = User({ id: "user_1", name: "Ada" })
const filters = Data.struct({ search: "books", sort: "price" })
const same = filters.equals(Data.struct({ search: "books", sort: "price" })) // => true
```

- Use `Brand.nominal` when a trusted boundary constructs values with `unsafeMake` (or boundary-specific `refine`/`is`).
- Use `Brand.refined` when one canonical schema owns the invariant. It requires a schema whose decoded and encoded types match and exposes `.parse`, `.is`, `.expect`, `.unsafeMake`, and `.schema`.
- `Data.struct`, `Data.tagged`, `Data.tuple`, and `Data.array` recursively copy and freeze values with structural `equals` and `hash`. They do not validate untrusted input; use `Schema.struct` / `Schema.tagged` at boundaries.
- `Data.TaggedError` builds native `Error` subclasses with a stable `_tag`, `Error.is(value)` static guard, `cause` chaining (including formatted `Caused by:` stacks), and `toJSON()` serialization.
