/**
 * Measure the TypeScript cost of deep fx schemas against the same schemas in
 * valibot: nested objects, pick/omit/partial chains and a union, each read
 * back through the decoded type. Reports the compiler's check time, instantiations and
 * types from `--extendedDiagnostics`, minus a file that only imports the library.
 *
 * Run with `pnpm bench:types`.
 */
import { execFileSync } from "node:child_process"
import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

const root = dirname(dirname(fileURLToPath(import.meta.url)))
/** The compiler `pnpm typecheck` runs. */
const tsrs = join(root, "node_modules", ".bin", "tsrs")
const temporary = await mkdtemp(join(root, ".bench-types-"))

const depth = 6
const width = 8

/** One nested object per level, `width` scalar fields each, built bottom-up. */
function nested(library) {
  const s = library === "fx" ? "Schema" : "v"
  const scalar = (index) =>
    library === "fx"
      ? [
          `${s}.pipe(${s}.string(), ${s}.minLength(1))`,
          `${s}.pipe(${s}.number(), ${s}.integer())`,
          `${s}.optional(${s}.boolean())`,
          `${s}.nullable(${s}.string())`,
        ][index % 4]
      : [
          `${s}.pipe(${s}.string(), ${s}.minLength(1))`,
          `${s}.pipe(${s}.number(), ${s}.integer())`,
          `${s}.exactOptional(${s}.boolean())`,
          `${s}.nullable(${s}.string())`,
        ][index % 4]
  const lines = []
  for (let level = depth; level >= 1; level--) {
    const fields = Array.from({ length: width }, (_, index) => `f${index}: ${scalar(index)}`)
    if (level < depth) fields.push(`child: Level${level + 1}`, `children: ${s}.array(Level${level + 1})`)
    lines.push(`const Level${level} = ${s}.object({ ${fields.join(", ")} })`)
  }
  return lines.join("\n")
}

const sources = {
  fx: `import { Schema } from "@understudy-build/fx"
${nested("fx")}
const Picked = Schema.pick(Level1, ["f0", "f1", "f2", "child"])
const Update = Schema.partial(Schema.omit(Level1, ["f3"]))
const Narrow = Schema.pick(Schema.partial(Level2), ["f0", "child"])
const Event = Schema.union(
  Schema.object({ type: Schema.literal("a"), level: Level3 }),
  Schema.object({ type: Schema.literal("b"), level: Level4 }),
  Schema.object({ type: Schema.literal("c"), update: Update }),
)
type Deep = Schema.Type<typeof Level1>
export const leaf = (value: Deep) => value.child.child.child.child.child.f0
export const picked = (value: Schema.Type<typeof Picked>) => value.child.children[0]?.f1
export const update = (value: Schema.Type<typeof Update>) => value.child?.f2
export const narrow = (value: Schema.Type<typeof Narrow>) => value.child?.f0
export const event = (value: Schema.Type<typeof Event>) => (value.type === "a" ? value.level.f0 : value.type)
export const wire = (value: Schema.Encoded<typeof Level1>) => value.children[0]?.f3
`,
  valibot: `import * as v from "valibot"
${nested("valibot")}
const Picked = v.pick(Level1, ["f0", "f1", "f2", "child"])
const Update = v.partial(v.omit(Level1, ["f3"]))
const Narrow = v.pick(v.partial(Level2), ["f0", "child"])
const Event = v.variant("type", [
  v.object({ type: v.literal("a"), level: Level3 }),
  v.object({ type: v.literal("b"), level: Level4 }),
  v.object({ type: v.literal("c"), update: Update }),
])
type Deep = v.InferOutput<typeof Level1>
export const leaf = (value: Deep) => value.child.child.child.child.child.f0
export const picked = (value: v.InferOutput<typeof Picked>) => value.child.children[0]?.f1
export const update = (value: v.InferOutput<typeof Update>) => value.child?.f2
export const narrow = (value: v.InferOutput<typeof Narrow>) => value.child?.f0
export const event = (value: v.InferOutput<typeof Event>) => (value.type === "a" ? value.level.f0 : value.type)
export const wire = (value: v.InferInput<typeof Level1>) => value.children[0]?.f3
`,
}

const metrics = ["Check time", "Instantiations", "Types"]

function diagnose(file) {
  const config = join(temporary, `${file}.tsconfig.json`)
  const output = execFileSync(tsrs, ["-p", config, "--extendedDiagnostics"], { encoding: "utf8" })
  return Object.fromEntries(
    output
      .split("\n")
      .map((line) => line.split(/:\s+/u))
      .filter(([name]) => metrics.includes(name?.trim()))
      .map(([name, value]) => [name.trim(), value.trim()]),
  )
}

try {
  const rows = []
  for (const [library, source] of Object.entries(sources)) {
    const file = `${library}.ts`
    await writeFile(join(temporary, file), source)
    await writeFile(
      join(temporary, `${file}.tsconfig.json`),
      JSON.stringify({
        extends: "../tsconfig.json",
        compilerOptions: {
          noEmit: true,
          rootDir: "..",
          skipLibCheck: true,
          paths: { "@understudy-build/fx": ["../src/index.ts"] },
        },
        include: [file],
      }),
    )
    // A file that only imports the library: its cost is subtracted below.
    const empty = `${library}.empty.ts`
    await writeFile(
      join(temporary, empty),
      library === "fx" ? 'export { Schema } from "@understudy-build/fx"\n' : 'export * as v from "valibot"\n',
    )
    await writeFile(
      join(temporary, `${empty}.tsconfig.json`),
      JSON.stringify({
        extends: `./${file}.tsconfig.json`,
        include: [empty],
      }),
    )
    const full = diagnose(file)
    const base = diagnose(empty)
    rows.push({
      library,
      "check ms (schemas only)": Math.round((parseFloat(full["Check time"]) - parseFloat(base["Check time"])) * 1000),
      "instantiations (schemas only)": Number(full.Instantiations) - Number(base.Instantiations),
      "types (schemas only)": Number(full.Types) - Number(base.Types),
    })
  }
  console.table(rows)
} finally {
  await rm(temporary, { recursive: true, force: true })
}
