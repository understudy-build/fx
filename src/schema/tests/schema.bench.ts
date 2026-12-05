import * as v from "valibot"
import { test } from "vitest"

import { Schema } from "../index.ts"

const users = Array.from({ length: 200 }, (_, index) => ({
  id: `user-${index}`,
  name: "Ada Lovelace",
  email: `ada${index}@example.com`,
  age: 36,
  tags: ["math", "engines", "poetry"],
  address: { street: "12 St James's Square", city: "London", zip: "SW1Y 4JH" },
  nickname: index % 2 === 0 ? "Ada" : undefined,
}))
const payload = JSON.parse(JSON.stringify(users)) as unknown

const FxUser = Schema.object({
  id: Schema.string(),
  name: Schema.pipe(Schema.string(), Schema.minLength(1), Schema.maxLength(100)),
  email: Schema.pipe(Schema.string(), Schema.email()),
  age: Schema.pipe(Schema.number(), Schema.integer(), Schema.min(0)),
  tags: Schema.array(Schema.string()),
  address: Schema.object({ street: Schema.string(), city: Schema.string(), zip: Schema.string() }),
  nickname: Schema.optional(Schema.string()),
})
const FxUsers = Schema.array(FxUser)

const ValibotUser = v.object({
  id: v.string(),
  name: v.pipe(v.string(), v.minLength(1), v.maxLength(100)),
  email: v.pipe(v.string(), v.email()),
  age: v.pipe(v.number(), v.integer(), v.minValue(0)),
  tags: v.array(v.string()),
  address: v.object({ street: v.string(), city: v.string(), zip: v.string() }),
  nickname: v.exactOptional(v.string()),
})
const ValibotUsers = v.array(ValibotUser)

test("decode 200 objects", async ({ bench }) => {
  await bench.compare(
    bench("fx", () => {
      Schema.decode(FxUsers, payload)
    }),
    bench("valibot", () => {
      v.safeParse(ValibotUsers, payload)
    }),
  )
})

const kinds = ["click", "view", "purchase", "refund"] as const
const events = Array.from({ length: 200 }, (_, index) => {
  const type = kinds[index % kinds.length]!
  if (type === "click") return { type, x: index, y: index * 2, target: "button" }
  if (type === "view") return { type, path: `/page/${index}`, durationMs: index * 10 }
  if (type === "purchase") return { type, sku: `sku-${index}`, quantity: 2, cents: 1999 }
  return { type, sku: `sku-${index}`, reason: "damaged" }
})
const eventPayload = JSON.parse(JSON.stringify(events)) as unknown

const FxEvents = Schema.array(
  Schema.union(
    Schema.object({ type: Schema.literal("click"), x: Schema.number(), y: Schema.number(), target: Schema.string() }),
    Schema.object({ type: Schema.literal("view"), path: Schema.string(), durationMs: Schema.number() }),
    Schema.object({
      type: Schema.literal("purchase"),
      sku: Schema.string(),
      quantity: Schema.pipe(Schema.number(), Schema.integer(), Schema.min(1)),
      cents: Schema.pipe(Schema.number(), Schema.integer()),
    }),
    Schema.object({ type: Schema.literal("refund"), sku: Schema.string(), reason: Schema.string() }),
  ),
)

const ValibotEvents = v.array(
  v.variant("type", [
    v.object({ type: v.literal("click"), x: v.number(), y: v.number(), target: v.string() }),
    v.object({ type: v.literal("view"), path: v.string(), durationMs: v.number() }),
    v.object({
      type: v.literal("purchase"),
      sku: v.string(),
      quantity: v.pipe(v.number(), v.integer(), v.minValue(1)),
      cents: v.pipe(v.number(), v.integer()),
    }),
    v.object({ type: v.literal("refund"), sku: v.string(), reason: v.string() }),
  ]),
)

test("decode 200 union members", async ({ bench }) => {
  await bench.compare(
    bench("fx", () => {
      Schema.decode(FxEvents, eventPayload)
    }),
    bench("valibot", () => {
      v.safeParse(ValibotEvents, eventPayload)
    }),
  )
})
