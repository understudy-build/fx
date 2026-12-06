import { execFileSync } from "node:child_process"
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { basename, dirname, join } from "node:path"

const root = dirname(import.meta.dirname)
const docsDir = join(root, "docs")

/** @param {string} source */
function rewriteImports(source) {
  return source
    .replaceAll('"@understudy-build/fx/http/node"', JSON.stringify(join(root, "src/http/node/index.ts")))
    .replaceAll('"@understudy-build/fx/http"', JSON.stringify(join(root, "src/http/index.ts")))
    .replaceAll('"@understudy-build/fx/worker/node"', JSON.stringify(join(root, "src/worker/node/index.ts")))
    .replaceAll('"@understudy-build/fx/worker"', JSON.stringify(join(root, "src/worker/index.ts")))
    .replaceAll('"@understudy-build/fx/stream"', JSON.stringify(join(root, "src/stream/index.ts")))
    .replaceAll('"@understudy-build/fx"', JSON.stringify(join(root, "src/index.ts")))
    .replaceAll('"vitest"', JSON.stringify(join(root, "node_modules/vitest/dist/index.js")))
}

const entries = await readdir(docsDir, { withFileTypes: true })
const markdownFiles = [
  join(root, "README.md"),
  ...entries
    .filter((entry) => entry.isFile() && entry.name.endsWith(".md"))
    .map((entry) => join(docsDir, entry.name))
    .toSorted(),
]

const temporary = await mkdtemp(join(tmpdir(), "fx-docs-check-"))

try {
  /** @type {string[]} */
  const snippetFiles = []

  const contents = await Promise.all(markdownFiles.map(async (file) => ({ file, text: await readFile(file, "utf8") })))

  /** @type {Array<{ path: string; code: string }>} */
  const writes = []
  for (const { file, text } of contents) {
    const stem = basename(file, ".md").toLowerCase()
    let index = 0
    for (const match of text.matchAll(/```ts\n([\s\S]*?)```/gu)) {
      index += 1
      const snippetPath = join(temporary, `${stem}-${String(index).padStart(2, "0")}.ts`)
      writes.push({ path: snippetPath, code: rewriteImports(match[1] ?? "") })
      snippetFiles.push(snippetPath)
    }
  }

  await Promise.all(writes.map(({ path, code }) => writeFile(path, code)))

  const tsconfigPath = join(temporary, "tsconfig.json")
  await writeFile(
    tsconfigPath,
    JSON.stringify(
      {
        compilerOptions: {
          target: "ESNext",
          module: "ESNext",
          moduleResolution: "bundler",
          allowImportingTsExtensions: true,
          noEmit: true,
          strict: true,
          skipLibCheck: true,
          typeRoots: [join(root, "node_modules/@types")],
          types: ["node"],
        },
        include: snippetFiles,
      },
      null,
      2,
    ),
  )

  execFileSync(join(root, "node_modules/.bin/tsrs"), ["-p", tsconfigPath, "--noEmit"], {
    stdio: "inherit",
  })

  console.log(`Typechecked ${snippetFiles.length} doc snippets across ${markdownFiles.length} files.`)
} finally {
  await rm(temporary, { recursive: true, force: true })
}
