import { describe, expect, it } from "vitest"

import { Exit } from "../index.ts"

describe("Exit.match", () => {
  const handlers = {
    Ok: (value: number) => `ok:${value}`,
    Err: (error: string) => `err:${error}`,
    Defect: (defect: unknown) => `defect:${String(defect)}`,
    Interrupted: (fiberId: number) => `interrupted:${fiberId}`,
  }

  it.each([
    [Exit.ok(1), "ok:1"],
    [Exit.err("boom"), "err:boom"],
    [Exit.defect("crash"), "defect:crash"],
    [Exit.interrupted(7), "interrupted:7"],
  ] as const)("passes each variant's payload to its handler", (exit, expected) => {
    expect(Exit.match(exit, handlers)).toBe(expected)
    expect(Exit.match(handlers)(exit)).toBe(expected)
  })
})
