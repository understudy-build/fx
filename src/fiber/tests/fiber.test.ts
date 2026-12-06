import { describe, expect, it } from "vitest"

import { Exit } from "../../exit/index.ts"
import { Fx } from "../../fx/index.ts"
import { Log } from "../../log/index.ts"
import { Provide } from "../../provide/index.ts"
import { Service } from "../../service/index.ts"
import { Fiber } from "../index.ts"

const delay = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms)
  })

describe("Fiber", () => {
  it("runs effects on a forked root fiber", async () => {
    const fiber = Fx.runFork(
      Fx.gen(function* () {
        yield* Fx.yieldNow()
        return 42
      }),
    )

    expect(fiber.status()).toBe("Running")
    await expect(fiber.await()).resolves.toEqual({ _tag: "Ok", value: 42 })
    expect(fiber.status()).toBe("Done")
  })

  it("joins child fibers", async () => {
    const program = Fx.gen(function* () {
      const child = yield* Fx.fork(
        Fx.gen(function* () {
          yield* Fx.yieldNow()
          return "child"
        }),
      )

      return yield* Fiber.join(child)
    })

    await expect(Fx.runPromise(program)).resolves.toEqual({ _tag: "Ok", value: "child" })
  })

  it("interrupts a detached join without interrupting its target", async () => {
    let targetStarted!: () => void
    const started = new Promise<void>((resolve) => {
      targetStarted = resolve
    })
    const target = Fx.runFork(
      Fx.promise(() => {
        targetStarted()
        return new Promise<never>(() => {})
      }),
    )
    await started

    let joinStarted!: () => void
    const joining = new Promise<void>((resolve) => {
      joinStarted = resolve
    })
    const joiner = Fx.runFork(
      Fx.gen(function* () {
        joinStarted()
        return yield* Fiber.join(target)
      }),
    )
    await joining

    const exit = await joiner.interrupt()

    expect(exit).toEqual({ _tag: "Interrupted", fiberId: joiner.id })
    expect(target.status()).toBe("Running")

    await target.interrupt()
  })

  it("replays every target failure channel through join", async () => {
    const failure = { _tag: "ExpectedFailure" } as const
    const defect = new Error("fiber defect")
    const interrupted = Fx.runFork(Fx.promise(() => new Promise<never>(() => {})))
    await interrupted.interrupt()

    const typedError = await Fx.runPromise(Fiber.join(Fx.runFork(Fx.err(failure))))
    const died = await Fx.runPromise(
      Fiber.join(
        Fx.runFork(
          Fx.gen(function* () {
            yield* Fx.ok(undefined)
            throw defect
          }),
        ),
      ),
    )
    const stopped = await Fx.runPromise(Fiber.join(interrupted))

    expect(typedError).toEqual(Exit.err(failure))
    expect(died).toEqual(Exit.defect(defect))
    expect(stopped).toEqual(Exit.interrupted(interrupted.id))
  })

  it("interrupts fibers cooperatively at yield boundaries", async () => {
    const fiber = Fx.runFork(
      Fx.gen(function* () {
        while (true) {
          yield* Fx.yieldNow()
        }
      }),
    )

    await delay(1)
    const interruptExit = await Fx.runPromise(Fiber.interrupt(fiber))

    expect(interruptExit).toEqual({
      _tag: "Ok",
      value: {
        _tag: "Interrupted",
        fiberId: fiber.id,
      },
    })
    expect(fiber.status()).toBe("Interrupted")
  })

  it("interrupts child fibers when the parent completes", async () => {
    const exit = await Fx.runPromise(
      Fx.gen(function* () {
        return yield* Fx.fork(
          Fx.gen(function* () {
            while (true) {
              yield* Fx.yieldNow()
            }
          }),
        )
      }),
    )

    if (exit._tag !== "Ok") throw new Error(`expected Ok, got ${exit._tag}`)
    await expect(Fx.runPromise(Fiber.await(exit.value))).resolves.toEqual({
      _tag: "Ok",
      value: {
        _tag: "Interrupted",
        fiberId: exit.value.id,
      },
    })
  })

  it("snapshots log context when forking", async () => {
    const events: Log.Event[] = []
    const logger: Log.Logger = { log: (event) => void events.push(event) }

    const program = Provide.layers(Log.layer(logger))(
      Log.withFields({ requestId: "req-1" })(
        Fx.gen(function* () {
          const child = yield* Fx.fork(
            Fx.gen(function* () {
              yield* Log.info("child")
            }),
          )
          yield* Log.info("parent", { requestId: "req-2" })
          yield* Fiber.join(child)
        }),
      ),
    )

    await Fx.runPromise(program)

    expect(events.find((event) => event.message === "parent")).toMatchObject({
      fields: { requestId: "req-2" },
    })
    expect(events.find((event) => event.message === "child")).toMatchObject({
      fields: { requestId: "req-1" },
    })
  })

  it("propagates service requirements through fork and forkDetached", async () => {
    const Greeting = Service.tag<string>()("ForkGreeting")
    const readGreeting = Fx.gen(function* () {
      yield* Fx.yieldNow()
      return yield* Greeting
    })

    const program = Fx.gen(function* () {
      const child = yield* Fx.fork(readGreeting)
      const detached = yield* Fx.forkDetached(readGreeting)
      return [yield* Fiber.join(child), yield* Fiber.join(detached)] as const
    })

    const exit = await Fx.runPromise(Provide.service(Greeting, "hello")(program))

    expect(exit).toEqual(Exit.ok(["hello", "hello"]))
  })
})
