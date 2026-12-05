import { describe, it, expect, vi } from "vitest"

import { Exit } from "../../exit/index.ts"
import { Fx } from "../../fx/index.ts"
import { Provide } from "../../provide/index.ts"
import { Service } from "../../service/index.ts"
import { Scope } from "../index.ts"

describe("Scope", () => {
  const FinalizerToken = Service.tag<string>()("FinalizerToken")

  it("registers synchronous cleanup atomically without an async boundary", () => {
    const scope = Scope.make()
    const cleanup = vi.fn<() => void>()
    const registration = scope.addFinalizer(() =>
      Fx.sync(() => {
        cleanup()
      }),
    )

    expect(Fx.runSync(registration)).toEqual(Exit.ok(undefined))
  })

  it("should run finalizers on close", async () => {
    const cleanupFn = vi.fn<() => void>()

    const scope = Scope.make()

    Fx.runSync(
      scope.addFinalizer(() =>
        Fx.sync(() => {
          cleanupFn()
        }),
      ),
    )

    const closeFx = scope.close()
    await Fx.runPromise(closeFx)

    expect(cleanupFn).toHaveBeenCalled()
  })

  it("closes with an Ok exit by default", () => {
    const scope = Scope.make()
    const exits: Exit.Exit<unknown, unknown>[] = []
    Fx.runSync(scope.addFinalizer((exit) => Fx.sync(() => void exits.push(exit))))

    expect(Fx.runSync(scope.close())).toEqual(Exit.ok(undefined))
    expect(exits).toEqual([Exit.ok(undefined)])
  })

  it("should run finalizers in LIFO order", async () => {
    const order: number[] = []
    const scope = Scope.make()

    Fx.runSync(
      scope.addFinalizer(() =>
        Fx.sync(() => {
          order.push(1)
        }),
      ),
    )

    Fx.runSync(
      scope.addFinalizer(() =>
        Fx.sync(() => {
          order.push(2)
        }),
      ),
    )

    Fx.runSync(
      scope.addFinalizer(() =>
        Fx.sync(() => {
          order.push(3)
        }),
      ),
    )

    const closeFx = scope.close()
    await Fx.runPromise(closeFx)

    expect(order).toEqual([3, 2, 1]) // LIFO order
  })

  it("should support forked scopes", async () => {
    const parentCleanup = vi.fn<() => void>()
    const childCleanup = vi.fn<() => void>()

    const parentScope = Scope.make()
    const childScope = parentScope.fork()

    Fx.runSync(
      parentScope.addFinalizer(() =>
        Fx.sync(() => {
          parentCleanup()
        }),
      ),
    )

    Fx.runSync(
      childScope.addFinalizer(() =>
        Fx.sync(() => {
          childCleanup()
        }),
      ),
    )

    // Closing parent should close child too
    const closeFx = parentScope.close()
    await Fx.runPromise(closeFx)

    expect(childCleanup).toHaveBeenCalled()
    expect(parentCleanup).toHaveBeenCalled()
  })

  it("should run finalizers with the active runtime services", () => {
    const observed: string[] = []
    const scope = Scope.make()

    Fx.runSync(
      Provide.service(
        FinalizerToken,
        "provided",
      )(
        scope.addFinalizer(() =>
          Fx.gen(function* () {
            observed.push(yield* FinalizerToken)
          }),
        ),
      ) as Fx.Fx<void>,
    )

    const exit = Fx.runSync(scope.close())

    expect(exit).toEqual({
      _tag: "Ok",
      value: undefined,
    })
    expect(observed).toEqual(["provided"])
  })

  it("delivers the initiating exit to every finalizer in child-before-parent LIFO order", () => {
    const order: string[] = []
    const exits: Exit.Exit<unknown, unknown>[] = []
    const failure = { reason: "failed" }
    const initiatingExit = Exit.err(failure)
    const parent = Scope.make()
    const firstChild = parent.fork()
    const secondChild = parent.fork()

    const register = (scope: typeof parent, label: string) =>
      Fx.runSync(
        scope.addFinalizer((exit) =>
          Fx.sync(() => {
            order.push(label)
            exits.push(exit)
          }),
        ),
      )

    register(parent, "parent-first")
    register(parent, "parent-last")
    register(firstChild, "first-child")
    register(secondChild, "second-child-first")
    register(secondChild, "second-child-last")

    expect(Fx.runSync(parent.close(initiatingExit))).toEqual(Exit.ok(undefined))
    expect(order).toEqual(["second-child-last", "second-child-first", "first-child", "parent-last", "parent-first"])
    expect(exits).toHaveLength(5)
    for (const exit of exits) expect(exit).toBe(initiatingExit)
  })

  it("keeps async descendant finalizers lazy until execution", async () => {
    const parent = Scope.make()
    const child = parent.fork()
    const callback = vi.fn<() => Fx.Fx<void>>(() => Fx.promise(() => Promise.resolve()))

    await Fx.runPromise(child.addFinalizer(callback))
    expect(callback).not.toHaveBeenCalled()

    const close = parent.close()
    expect(callback).not.toHaveBeenCalled()

    expect(await Fx.runPromise(close)).toEqual(Exit.ok(undefined))
    expect(callback).toHaveBeenCalledOnce()
  })

  it("shares repeated and concurrent async close executions", async () => {
    const scope = Scope.make()
    let finish: () => void = () => {}
    const canFinish = new Promise<void>((resolve) => {
      finish = resolve
    })
    const callback = vi.fn<() => Fx.Fx<void>>(() => Fx.promise(() => canFinish))

    await Fx.runPromise(scope.addFinalizer(callback))
    const firstClose = scope.close()
    const secondClose = scope.close(Exit.err("ignored"))
    const firstRun = Fx.runPromise(firstClose as Fx.Fx<void>)
    const secondRun = Fx.runPromise(secondClose as Fx.Fx<void>)
    finish()

    expect(await firstRun).toEqual(Exit.ok(undefined))
    expect(await secondRun).toEqual(Exit.ok(undefined))
    expect(callback).toHaveBeenCalledOnce()
    expect(await Fx.runPromise(scope.close(Exit.defect("ignored")))).toEqual(Exit.ok(undefined))
    expect(await Fx.runPromise(scope.close(Exit.interrupted(99)) as Fx.Fx<void>)).toEqual(Exit.ok(undefined))
    expect(callback).toHaveBeenCalledOnce()
  })

  it("continues after finalizer defects and reports them in execution order", () => {
    const scope = Scope.make()
    const firstDefect = new Error("first")
    const secondDefect = new Error("second")
    const ran: string[] = []

    Fx.runSync(
      scope.addFinalizer(() => {
        ran.push("registered-first")
        throw secondDefect
      }),
    )
    Fx.runSync(
      scope.addFinalizer(() => {
        ran.push("registered-second")
        throw firstDefect
      }),
    )
    Fx.runSync(
      scope.addFinalizer(() =>
        Fx.sync(() => {
          ran.push("registered-last")
        }),
      ),
    )

    const initiatingExit = Exit.interrupted(7)
    const result = Fx.runSync(scope.close(initiatingExit) as Fx.Fx<void>)

    expect(ran).toEqual(["registered-last", "registered-second", "registered-first"])
    expect(result).toEqual(
      Exit.defect({
        _tag: "FinalizationDefect",
        originalExit: initiatingExit,
        defects: [firstDefect, secondDefect],
      }),
    )
  })

  it("rejects registration and forking after close begins", () => {
    const scope = Scope.make()
    scope.close()

    const registration = Fx.runSync(
      scope.addFinalizer(() => {
        throw new Error("finalizer must not run")
      }),
    )

    expect(registration._tag).toBe("Defect")
    expect(() => scope.fork()).toThrow("Cannot fork a child while scope is Closing.")
  })
})
