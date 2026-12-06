import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { cp, mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises"
import { createRequire } from "node:module"
import { tmpdir } from "node:os"
import { dirname, join, relative, resolve } from "node:path"
import { fileURLToPath } from "node:url"

/* oxlint-disable no-await-in-loop -- Build fixtures sequentially and traverse their dependency graphs deterministically. */
import { rolldown } from "rolldown"

const root = dirname(dirname(fileURLToPath(import.meta.url)))
const require = createRequire(import.meta.url)
/** @type {unknown} */
const metadata = JSON.parse(await readFile(require.resolve("rolldown/package.json"), "utf8"))
assert.ok(
  typeof metadata === "object" && metadata !== null && "version" in metadata && typeof metadata.version === "string",
)
const version = metadata.version
const temporary = await mkdtemp(join(tmpdir(), "fx-runtime-package-"))
const shared = `import { Fx, Layer, Runtime } from "@understudy-build/fx";
const opened = await Runtime.open(Layer.merge());
if (opened._tag !== "Ok") throw new Error("startup");
const runtime = opened.value;`
const http = `import { Server } from "@understudy-build/fx/http"; ${shared}
const app = Server.router([Server.get("/", () => Fx.ok(Server.json({ ok: true })))]);`
const fixtures = {
  utility: 'import { Option } from "@understudy-build/fx"; export const present = Option.isSome;',
  runtime: `${shared} export { runtime };`,
  schema: `import { Schema } from "@understudy-build/fx";
export const decode = Schema.decode(Schema.object({ id: Schema.pipe(Schema.string(), Schema.uuid()) }));`,
  server: `${http} export const fetch = Server.handler(Server.respond(app, {}), runtime);`,
  client: `import { Client } from "@understudy-build/fx/http"; export const client = Client.layer({ url: "https://example.com" });`,
  api: `import { Schema } from "@understudy-build/fx"; import { Api } from "@understudy-build/fx/http";
const ping = Api.get("/ping", { success: Schema.object({ ok: Schema.boolean() }) });
export const document = Api.openapi([ping], { info: { title: "API", version: "1" } });
export const call = Api.call(ping);`,
  node: `import { Node } from "@understudy-build/fx/http/node"; ${http} export const layer = Node.serve(Server.respond(app, {}));`,
  worker: `import { Worker } from "@understudy-build/fx/worker"; export const double = Worker.fn((n) => n * 2); export const pool = Worker.webPool({ maxWorkers: 2 });`,
  workerNode: `import { Worker } from "@understudy-build/fx/worker"; import { NodeWorker } from "@understudy-build/fx/worker/node"; export const double = Worker.fn((n) => n * 2); export const pool = NodeWorker.pool({ maxWorkers: 2 });`,
}
/** @type {Record<string, {bytes: number, external: string[], modules: string[]}>} */
const reports = {}
/** @type {string[]} */
const directModules = []
const report = {
  bundler: `rolldown ${version}`,
  target: "node24.11",
  format: "esm",
  minify: true,
  externalPolicy: ["node:*"],
  fixtures: reports,
  directNode: { modules: directModules },
}

try {
  await mkdir(join(temporary, "node_modules/@understudy-build"), { recursive: true })
  const installed = join(temporary, "node_modules/@understudy-build/fx")
  await mkdir(installed)
  await cp(join(root, "dist"), join(installed, "dist"), { recursive: true })
  await cp(join(root, "package.json"), join(installed, "package.json"))
  for (const [name, source] of Object.entries(fixtures)) {
    const entry = join(temporary, `${name}.mjs`)
    await writeFile(entry, source)
    const bundle = await rolldown({
      input: entry,
      platform: "node",
      transform: { target: "node24.11" },
      external: (id) => id.startsWith("node:"),
    })
    try {
      const generated = await bundle.generate({ format: "esm", minify: true })
      const chunks = generated.output.filter((file) => file.type === "chunk")
      const code = chunks.map((chunk) => chunk.code).join("\n")
      const modules = [...new Set(chunks.flatMap((chunk) => Object.keys(chunk.modules)))].map((id) =>
        id.startsWith(installed) ? relative(installed, id) : relative(temporary, id),
      )
      const external = [...new Set(chunks.flatMap((chunk) => chunk.imports.concat(chunk.dynamicImports)))]
      report.fixtures[name] = { bytes: Buffer.byteLength(code), external, modules }
      assert.ok(!/valibot|zod/u.test(code), `${name} pulled in a schema provider`)
      if (name === "utility" || name === "runtime" || name === "schema") {
        assert.ok(!modules.some((id) => id.startsWith("dist/http/")), `${name} reaches http code`)
        assert.ok(!modules.some((id) => id.startsWith("dist/worker/")), `${name} reaches worker code`)
      }
      // Platform-agnostic entries run on any host: no Node module.
      if (name === "server" || name === "client" || name === "api" || name === "worker")
        assert.deepEqual(external, [], `${name} requires an external module`)
      if (name === "node") assert.ok(external.includes("node:http"), "Node.serve must listen with node:http")
      if (name === "workerNode")
        assert.ok(external.includes("node:worker_threads"), "NodeWorker must use node:worker_threads")
    } finally {
      await bundle.close()
    }
  }

  /** @type {Set<string>} */
  const visited = new Set()
  /** @param {string} file */
  const inspect = async (file) => {
    if (visited.has(file)) return
    visited.add(file)
    const code = await readFile(file, "utf8")
    for (const match of code.matchAll(/(?:from\s*|import\s*)["'](\.[^"']+)["']/gu))
      await inspect(resolve(dirname(file), match[1]))
  }
  await inspect(join(root, "dist/index.js"))
  report.directNode = { modules: [...visited].map((file) => relative(root, file)) }
  // Relative paths: the checkout itself may sit under a directory named http.
  assert.ok(
    !report.directNode.modules.some((file) => file.startsWith("dist/http/")),
    "Direct Node root import reaches http code",
  )
  assert.ok(
    !report.directNode.modules.some((file) => file.startsWith("dist/worker/")),
    "Direct Node root import reaches worker code",
  )
  execFileSync(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      'import { Runtime, Layer } from "@understudy-build/fx"; const opened = await Runtime.open(Layer.merge()); if (opened._tag !== "Ok") throw new Error("startup"); await opened.value.close();',
    ],
    { cwd: temporary },
  )
  execFileSync(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `import assert from "node:assert/strict";
      import { Fx, Layer, Runtime } from "@understudy-build/fx";
      import { Server } from "@understudy-build/fx/http";
      import { Node } from "@understudy-build/fx/http/node";
      const app = Server.respond(Server.router([Server.get("/", () => Fx.ok(Server.json({ ok: true })))]), {});
      const opened = await Runtime.open(Node.serve(app, { host: "127.0.0.1" }));
      assert.equal(opened._tag, "Ok");
      const address = await opened.value.runPromise(Fx.gen(function* () { return yield* Node.Address }));
      const response = await fetch("http://127.0.0.1:" + address.value.port + "/");
      assert.deepEqual(await response.json(), { ok: true });
      await opened.value.close();`,
    ],
    { cwd: temporary },
  )
  execFileSync(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `import assert from "node:assert/strict";
      import { Fx, Provide } from "@understudy-build/fx";
      import { Worker } from "@understudy-build/fx/worker";
      import { NodeWorker } from "@understudy-build/fx/worker/node";
      const double = Worker.fn((n) => n * 2);
      const exit = await Fx.runPromise(Provide.layers(NodeWorker.pool({ maxWorkers: 1 }))(double(21)));
      assert.deepEqual(exit, { _tag: "Ok", value: 42 });`,
    ],
    { cwd: temporary },
  )
  const output = process.argv[2]
  if (output !== undefined) await writeFile(resolve(output), `${JSON.stringify(report, null, 2)}\n`)
  process.stdout.write(
    `${JSON.stringify({ bundler: report.bundler, bytes: Object.fromEntries(Object.entries(report.fixtures).map(([name, fixture]) => [name, fixture.bytes])) }, null, 2)}\n`,
  )
} finally {
  await rm(temporary, { recursive: true, force: true })
}
