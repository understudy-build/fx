import { cp, mkdtemp, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

import ts from "typescript"

const packageRoot = dirname(dirname(fileURLToPath(import.meta.url)))
const consumerRoot = await mkdtemp(join(tmpdir(), "fx-service-identity-"))
const installedPackage = join(consumerRoot, "node_modules", "@understudy-build", "fx")
const installedStandardSchema = join(consumerRoot, "node_modules", "@standard-schema", "spec")
const standardSchemaPackage = dirname(dirname(fileURLToPath(import.meta.resolve("@standard-schema/spec"))))

try {
  await mkdir(installedPackage, { recursive: true })
  await mkdir(dirname(installedStandardSchema), { recursive: true })
  await cp(join(packageRoot, "dist"), join(installedPackage, "dist"), { recursive: true })
  await cp(join(packageRoot, "package.json"), join(installedPackage, "package.json"))
  await cp(standardSchemaPackage, installedStandardSchema, { recursive: true })
  const consumers = (await readdir(join(packageRoot, "test-dts"))).filter((file) => file.endsWith(".consumer.ts"))
  await Promise.all(
    consumers.map(async (consumer) =>
      writeFile(join(consumerRoot, consumer), await readFile(join(packageRoot, "test-dts", consumer), "utf8")),
    ),
  )
  await writeFile(
    join(consumerRoot, "tsconfig.json"),
    JSON.stringify({
      compilerOptions: {
        strict: true,
        module: "NodeNext",
        moduleResolution: "NodeNext",
        noEmit: true,
        target: "ESNext",
        skipLibCheck: false,
      },
      include: consumers.filter(
        (consumer) => consumer !== "brand-portability.consumer.ts" && consumer !== "schema.consumer.ts",
      ),
    }),
  )

  const configPath = join(consumerRoot, "tsconfig.json")
  const configFile = ts.readConfigFile(configPath, (fileName) => ts.sys.readFile(fileName))
  const parsed = ts.parseJsonConfigFileContent(configFile.config, ts.sys, consumerRoot, undefined, configPath)
  const program = ts.createProgram(parsed.fileNames, parsed.options)
  const diagnostics = ts.getPreEmitDiagnostics(program)

  if (diagnostics.length > 0) {
    process.stderr.write(
      ts.formatDiagnosticsWithColorAndContext(diagnostics, {
        getCanonicalFileName: (fileName) => fileName,
        getCurrentDirectory: () => consumerRoot,
        getNewLine: () => "\n",
      }),
    )
    process.exitCode = 1
  }

  await writeFile(
    join(consumerRoot, "schema-tsconfig.json"),
    JSON.stringify({
      compilerOptions: {
        strict: true,
        declaration: true,
        emitDeclarationOnly: true,
        module: "NodeNext",
        moduleResolution: "NodeNext",
        outDir: "dist",
        rootDir: ".",
        target: "ESNext",
        skipLibCheck: true,
      },
      include: ["schema.consumer.ts"],
    }),
  )
  const schemaConfigPath = join(consumerRoot, "schema-tsconfig.json")
  const schemaConfigFile = ts.readConfigFile(schemaConfigPath, (fileName) => ts.sys.readFile(fileName))
  const parsedSchemaConfig = ts.parseJsonConfigFileContent(
    schemaConfigFile.config,
    ts.sys,
    consumerRoot,
    undefined,
    schemaConfigPath,
  )
  const schemaProgram = ts.createProgram(parsedSchemaConfig.fileNames, parsedSchemaConfig.options)
  const schemaEmitResult = schemaProgram.emit()
  const schemaDiagnostics = [...ts.getPreEmitDiagnostics(schemaProgram), ...schemaEmitResult.diagnostics]

  if (schemaDiagnostics.length > 0) {
    process.stderr.write(
      ts.formatDiagnosticsWithColorAndContext(schemaDiagnostics, {
        getCanonicalFileName: (fileName) => fileName,
        getCurrentDirectory: () => consumerRoot,
        getNewLine: () => "\n",
      }),
    )
    process.exitCode = 1
  } else {
    const schemaConsumerDeclaration = await readFile(join(consumerRoot, "dist", "schema.consumer.d.ts"), "utf8")
    if (
      !/Schema\.Tagged</u.test(schemaConsumerDeclaration) ||
      !/Schema\.ObjectSchema</u.test(schemaConsumerDeclaration)
    ) {
      process.stderr.write("Schema declarations do not use the public Schema.Tagged and Schema.ObjectSchema exports.\n")
      process.exitCode = 1
    }
    if (
      /node_modules\/.*@understudy-build\/fx\/dist|\/(?:brand|pipeable|result|schema)\.[\w-]+\.m?js/u.test(
        schemaConsumerDeclaration,
      )
    ) {
      process.stderr.write("Schema declarations reference an internal fx declaration module.\n")
      process.exitCode = 1
    }
  }

  await writeFile(
    join(consumerRoot, "brand-tsconfig.json"),
    JSON.stringify({
      compilerOptions: {
        strict: true,
        declaration: true,
        emitDeclarationOnly: true,
        module: "NodeNext",
        moduleResolution: "NodeNext",
        outDir: "dist",
        rootDir: ".",
        target: "ESNext",
        skipLibCheck: true,
      },
      include: ["brand-portability.consumer.ts"],
    }),
  )
  const brandConfigPath = join(consumerRoot, "brand-tsconfig.json")
  const brandConfigFile = ts.readConfigFile(brandConfigPath, (fileName) => ts.sys.readFile(fileName))
  const parsedBrandConfig = ts.parseJsonConfigFileContent(
    brandConfigFile.config,
    ts.sys,
    consumerRoot,
    undefined,
    brandConfigPath,
  )
  const brandProgram = ts.createProgram(parsedBrandConfig.fileNames, parsedBrandConfig.options)
  const brandEmitResult = brandProgram.emit()
  const brandDiagnostics = [...ts.getPreEmitDiagnostics(brandProgram), ...brandEmitResult.diagnostics]

  if (brandDiagnostics.length > 0) {
    process.stderr.write(
      ts.formatDiagnosticsWithColorAndContext(brandDiagnostics, {
        getCanonicalFileName: (fileName) => fileName,
        getCurrentDirectory: () => consumerRoot,
        getNewLine: () => "\n",
      }),
    )
    process.exitCode = 1
  } else {
    const brandConsumerDeclaration = await readFile(
      join(consumerRoot, "dist", "brand-portability.consumer.d.ts"),
      "utf8",
    )
    if (!/Brand\.BrandRefinement<.+"TeamId">/su.test(brandConsumerDeclaration)) {
      process.stderr.write("Brand consumer declaration does not use the public Brand.BrandRefinement export.\n")
      process.exitCode = 1
    }
    if (/brand\.types-|node_modules\/.*@understudy-build\/fx\/dist/u.test(brandConsumerDeclaration)) {
      process.stderr.write("Brand consumer declaration references an internal fx declaration module.\n")
      process.exitCode = 1
    }
  }

  // Only declarations a consumer can reach matter: start at every public entry and follow relative imports.
  const manifest = JSON.parse(await readFile(join(packageRoot, "package.json"), "utf8"))
  const pending = Object.values(manifest.exports)
    .map((entry) => entry.types)
    .filter((types) => typeof types === "string")
    .map((types) => join(packageRoot, types))
  const reachable = new Map()
  while (pending.length > 0) {
    const file = pending.pop()
    if (reachable.has(file)) continue
    const code = await readFile(file, "utf8")
    reachable.set(file, code)
    // Declarations keep the source's `.ts` specifiers; TypeScript resolves them to the `.d.ts` beside them.
    for (const match of code.matchAll(/(?:from\s*|import\s*\(\s*)["'](\.[^"']+)\.(?:ts|js)["']/gu)) {
      pending.push(join(dirname(file), `${match[1]}.d.ts`))
    }
  }
  const declarations = [...reachable.values()].join("\n")
  const leakedProtocol = declarations.match(
    /\b(?:MemoMap|LayerBuild)\b|\b(?:type|interface)\s+LayerNode\b|readonly\s+build\s*[:(]/u,
  )
  if (leakedProtocol !== null) {
    process.stderr.write(`Layer declarations expose internal protocol ${JSON.stringify(leakedProtocol[0])}.\n`)
    process.exitCode = 1
  }
} finally {
  await rm(consumerRoot, { recursive: true, force: true })
}
