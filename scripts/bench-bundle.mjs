/**
 * Compare the minified and gzipped bundle cost of fx Schema with valibot for
 * the same schemas. Fx is bundled from `dist`, as a consumer installs it.
 * "schema gzip ratio" subtracts the baseline every fx user already pays.
 *
 * Run with `pnpm bench:bundle`, which builds first.
 */
import { cp, mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { gzipSync } from "node:zlib"

/* oxlint-disable no-await-in-loop -- Fixtures bundle one after another so their sizes stay comparable. */
import { rolldown } from "rolldown"

const root = dirname(dirname(fileURLToPath(import.meta.url)))
const temporary = await mkdtemp(join(tmpdir(), "fx-bench-bundle-"))

/** What any fx user already pays: `Result` and a tagged error, with no schema. */
const baseline = `import { Data, Result } from "@understudy-build/fx"
class Failed extends Data.TaggedError("Failed") {}
export const check = (value) => (typeof value === "string" ? Result.ok(value) : Result.err(new Failed()))`

const fixtures = {
  object: {
    fx: `import { Schema } from "@understudy-build/fx"
const User = Schema.object({
  id: Schema.pipe(Schema.string(), Schema.uuid()),
  email: Schema.pipe(Schema.string(), Schema.email()),
  name: Schema.pipe(Schema.string(), Schema.minLength(1)),
  age: Schema.pipe(Schema.number(), Schema.integer(), Schema.min(0)),
})
export const decode = Schema.decode(User)`,
    valibot: `import * as v from "valibot"
const User = v.object({
  id: v.pipe(v.string(), v.uuid()),
  email: v.pipe(v.string(), v.email()),
  name: v.pipe(v.string(), v.minLength(1)),
  age: v.pipe(v.number(), v.integer(), v.minValue(0)),
})
export const decode = (input) => v.safeParse(User, input)`,
  },
  union: {
    fx: `import { Schema } from "@understudy-build/fx"
const Event = Schema.union(
  Schema.object({ type: Schema.literal("click"), x: Schema.number(), y: Schema.number() }),
  Schema.object({ type: Schema.literal("view"), path: Schema.string() }),
  Schema.object({ type: Schema.literal("buy"), sku: Schema.string(), quantity: Schema.number() }),
)
export const decode = Schema.decode(Schema.array(Event))`,
    valibot: `import * as v from "valibot"
const Event = v.variant("type", [
  v.object({ type: v.literal("click"), x: v.number(), y: v.number() }),
  v.object({ type: v.literal("view"), path: v.string() }),
  v.object({ type: v.literal("buy"), sku: v.string(), quantity: v.number() }),
])
export const decode = (input) => v.safeParse(v.array(Event), input)`,
  },
  form: {
    fx: `import { Schema } from "@understudy-build/fx"
const Signup = Schema.object({
  email: Schema.pipe(Schema.string(), Schema.email()),
  password: Schema.pipe(Schema.string(), Schema.minLength(12), Schema.maxLength(128)),
  nickname: Schema.optional(Schema.string()),
  plan: Schema.optional(Schema.literal("free", "pro"), { default: () => "free" }),
  birthday: Schema.nullable(Schema.pipe(Schema.string(), Schema.isoDate())),
  tags: Schema.array(Schema.string()),
})
export const decode = Schema.decode(Signup)
export const message = Schema.message`,
    valibot: `import * as v from "valibot"
const Signup = v.object({
  email: v.pipe(v.string(), v.email()),
  password: v.pipe(v.string(), v.minLength(12), v.maxLength(128)),
  nickname: v.exactOptional(v.string()),
  plan: v.optional(v.picklist(["free", "pro"]), "free"),
  birthday: v.nullable(v.pipe(v.string(), v.isoDate())),
  tags: v.array(v.string()),
})
export const decode = (input) => v.safeParse(Signup, input)
export const message = (issue) => issue.message`,
  },
}

async function measure(entry) {
  const bundle = await rolldown({ input: entry, platform: "node", transform: { target: "node24.11" } })
  try {
    const generated = await bundle.generate({ format: "esm", minify: true })
    const code = generated.output
      .filter((file) => file.type === "chunk")
      .map((chunk) => chunk.code)
      .join("\n")
    return { min: Buffer.byteLength(code), gzip: gzipSync(code).byteLength }
  } finally {
    await bundle.close()
  }
}

try {
  const installed = join(temporary, "node_modules/@understudy-build/fx")
  await mkdir(installed, { recursive: true })
  await cp(join(root, "dist"), join(installed, "dist"), { recursive: true })
  await cp(join(root, "package.json"), join(installed, "package.json"))
  await symlink(join(root, "node_modules/valibot"), join(temporary, "node_modules/valibot"))

  const floorEntry = join(temporary, "baseline.fx.mjs")
  await writeFile(floorEntry, baseline)
  const floor = await measure(floorEntry)
  const rows = [{ fixture: "baseline (Result + TaggedError)", "fx min": floor.min, "fx gzip": floor.gzip }]
  for (const [name, sources] of Object.entries(fixtures)) {
    const sizes = {}
    for (const [library, source] of Object.entries(sources)) {
      const entry = join(temporary, `${name}.${library}.mjs`)
      await writeFile(entry, source)
      sizes[library] = await measure(entry)
    }
    rows.push({
      fixture: name,
      "fx min": sizes.fx.min,
      "valibot min": sizes.valibot.min,
      "fx gzip": sizes.fx.gzip,
      "valibot gzip": sizes.valibot.gzip,
      "gzip ratio": Number((sizes.fx.gzip / sizes.valibot.gzip).toFixed(2)),
      "schema gzip ratio": Number(((sizes.fx.gzip - floor.gzip) / sizes.valibot.gzip).toFixed(2)),
    })
  }
  console.table(rows)
} finally {
  await rm(temporary, { recursive: true, force: true })
}
