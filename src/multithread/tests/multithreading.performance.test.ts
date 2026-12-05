import { describe, expect, it } from "vitest"

import { Fx } from "../../fx/index.ts"
import { Provide } from "../../provide/index.ts"
import { Multithread } from "../index.ts"

const describePerformance = process.env["RUN_MULTITHREAD_PERFORMANCE"] === "1" ? describe : describe.skip

const measureAsync = async <A>(fn: () => Promise<A>): Promise<{ readonly value: A; readonly ms: number }> => {
  const startedAt = performance.now()
  const value = await fn()
  return {
    value,
    ms: performance.now() - startedAt,
  }
}

const fibonacci = (n: number): number => (n <= 1 ? n : fibonacci(n - 1) + fibonacci(n - 2))

const runSequentially = async (inputs: readonly number[]): Promise<readonly number[]> => inputs.map(fibonacci)

const workerFibonacci = (n: number): number => {
  const fib = (value: number): number => (value <= 1 ? value : fib(value - 1) + fib(value - 2))
  return fib(n)
}

const runInParallelWorkers = (inputs: readonly number[]) => Multithread.map(inputs, workerFibonacci)

const getPerformanceInputs = (): readonly number[] => {
  const input = Number.parseInt(process.env["MULTITHREAD_PERFORMANCE_FIBONACCI_INPUT"] ?? "37", 10)
  const tasks = Number.parseInt(process.env["MULTITHREAD_PERFORMANCE_TASKS"] ?? "4", 10)

  return Array.from({ length: tasks }, () => input)
}

const getExpectedMinimumSpeedup = (): number | undefined => {
  if (process.env["MULTITHREAD_PERFORMANCE_EXPECT_SPEEDUP"] !== "1") {
    return undefined
  }

  return Number.parseFloat(process.env["MULTITHREAD_PERFORMANCE_MIN_SPEEDUP"] ?? "1")
}

describePerformance("Multithread performance", () => {
  it("measures expensive Fibonacci calculations in parallel workers", async () => {
    const inputs = getPerformanceInputs()
    const pooled = Provide.layers(Multithread.layer({ maxWorkers: inputs.length }))

    const exit = await Fx.runPromise(
      pooled(
        Fx.gen(function* () {
          // Warm up the workers so this test compares work scheduling, not worker startup.
          yield* runInParallelWorkers(inputs)
          const sequential = yield* Fx.promise(() => measureAsync(() => runSequentially(inputs)))
          const startedAt = performance.now()
          const value = yield* runInParallelWorkers(inputs)
          return { sequential, multithread: { value, ms: performance.now() - startedAt } }
        }),
      ),
    )

    if (exit._tag !== "Ok") throw new Error(`expected Ok, got ${exit._tag}`)
    const { sequential, multithread } = exit.value
    const speedup = sequential.ms / multithread.ms

    expect(multithread.value).toEqual(sequential.value)
    console.info(
      `fibonacci=${inputs[0]} tasks=${inputs.length} sequential=${Math.round(sequential.ms)}ms multithread=${Math.round(multithread.ms)}ms speedup=${speedup.toFixed(2)}x`,
    )

    // Without MULTITHREAD_PERFORMANCE_EXPECT_SPEEDUP=1 the floor is 0, so local runs only report the ratio.
    expect(speedup).toBeGreaterThanOrEqual(getExpectedMinimumSpeedup() ?? 0)
  })
})
