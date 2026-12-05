import { describe, it, expect, vi } from "vitest"

import { Data } from "../../data/index.ts"
import { Fx } from "../../fx/index.ts"
import type { Result } from "../../result/result.types.ts"
import { Service } from "../../service/index.ts"
import { Layer } from "../index.ts"

type ConfigService = {
  readonly dbUrl: string
  readonly logLevel: "debug" | "info" | "error"
}

const Config = Service.tag<ConfigService>()("Config")

type LoggerService = {
  readonly info: (msg: string) => void
  readonly error: (msg: string) => void
  readonly debug: (msg: string) => void
}

const Logger = Service.tag<LoggerService>()("Logger")

type DatabaseService = {
  readonly query: <T>(sql: string) => Result<T[], DatabaseError>
  readonly execute: (sql: string) => Result<void, DatabaseError>
}

// Database service - used in type examples
const _Database = Service.tag<DatabaseService>()("Database")
void _Database

class DatabaseError extends Data.TaggedError("DatabaseError")<{ message: string }> {}

const ConfigLive = Layer.ok(Config, {
  dbUrl: "postgres://localhost:5432/test",
  logLevel: "info" as const,
})

describe("Layer", () => {
  it("should create layer with Layer.ok", () => {
    const layer = Layer.ok(Config, {
      dbUrl: "postgres://localhost",
      logLevel: "info",
    })

    expect("build" in layer).toBe(false)
  })

  it("should create layer with Layer.err", () => {
    const layer = Layer.err(new DatabaseError({ message: "Connection failed" }))

    expect("build" in layer).toBe(false)
  })

  it("should create layer with dependencies using Layer.fx", () => {
    const LoggerLive = Layer.fx(
      Logger,
      Fx.gen(function* () {
        const config = yield* Config

        return {
          info: (msg: string) => config.logLevel !== "error" && console.log(`[INFO] ${msg}`),
          error: (msg: string) => console.error(`[ERROR] ${msg}`),
          debug: (msg: string) => config.logLevel === "debug" && console.log(`[DEBUG] ${msg}`),
        }
      }),
    )

    expect("build" in LoggerLive).toBe(false)
  })

  it("should merge multiple layers", () => {
    const LoggerLive = Layer.ok(Logger, {
      info: vi.fn<(msg: string) => void>(),
      error: vi.fn<(msg: string) => void>(),
      debug: vi.fn<(msg: string) => void>(),
    })

    const AppLayer = Layer.merge(ConfigLive, LoggerLive)

    expect("build" in AppLayer).toBe(false)
  })
})
