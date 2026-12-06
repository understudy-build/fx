import { describe, expect, it, vi } from "vitest"

import { Exit } from "../../exit/index.ts"
import { Layer } from "../../layer/index.ts"
import { Log } from "../../log/index.ts"
import { Provide } from "../../provide/index.ts"
import { Service } from "../../service/index.ts"
import { Fx } from "../index.ts"

describe("Fx resource lifecycle", () => {
  it("runs a synchronous ensuring finalizer once with the successful exit", async () => {
    const exits: Exit.Exit<number, never>[] = []
    const finalizer = vi.fn<(exit: Exit.Exit<number, never>) => Fx.Fx<void>>((exit) =>
      Fx.sync(() => void exits.push(exit)),
    )

    const result = await Fx.runPromise(
      Fx.ensuring(
        Fx.sync(() => 42),
        finalizer,
      ),
    )

    expect(result).toEqual(Exit.ok(42))
    expect(finalizer).toHaveBeenCalledOnce()
    expect(exits).toHaveLength(1)
    expect(exits[0]).toEqual(result)
  })

  it("delivers typed failures to ensuring without changing their identity", async () => {
    const error = { reason: "typed" }
    let observed: Exit.Exit<never, typeof error> | undefined

    const result = await Fx.runPromise(
      Fx.ensuring(
        Fx.gen(function* () {
          return yield* Fx.err(error)
        }),
        (exit) =>
          Fx.sync(() => {
            observed = exit
          }),
      ),
    )

    expect(result).toEqual(Exit.err(error))
    if (observed?._tag !== "Err") throw new Error(`expected Err, got ${observed?._tag}`)
    expect(observed.error).toBe(error)
  })

  it("delivers defects to ensuring without changing their identity", async () => {
    const defect = new Error("boom")
    let observed: Exit.Exit<never, never> | undefined

    const result = await Fx.runPromise(
      Fx.ensuring(
        Fx.sync(() => {
          throw defect
        }),
        (exit) =>
          Fx.sync(() => {
            observed = exit
          }),
      ),
    )

    expect(result).toEqual(Exit.defect(defect))
    if (observed?._tag !== "Defect") throw new Error(`expected Defect, got ${observed?._tag}`)
    expect(observed.defect).toBe(defect)
  })

  it("delivers interruption to ensuring and still runs cleanup", async () => {
    let observed: Exit.Exit<number, never> | undefined
    const effect = Fx.ensuring(
      Fx.gen(function* () {
        yield* Fx.yieldNow()
        yield* Fx.yieldNow()
        return 1
      }),
      (exit) =>
        Fx.sync(() => {
          observed = exit
        }),
    )

    const fiber = Fx.runFork(effect)
    const result = await fiber.interrupt()

    expect(result._tag).toBe("Interrupted")
    expect(observed).toEqual(result)
  })

  it("masks interruption until an asynchronous finalizer completes", async () => {
    let startCleanup: () => void = () => {}
    const cleanupStarted = new Promise<void>((resolve) => {
      startCleanup = resolve
    })
    let finishCleanup: () => void = () => {}
    const cleanupCanFinish = new Promise<void>((resolve) => {
      finishCleanup = resolve
    })
    let cleanupCompleted = false

    const effect = Fx.ensuring(
      Fx.sync(() => "value"),
      () =>
        Fx.gen(function* () {
          startCleanup()
          yield* Fx.promise(() => cleanupCanFinish)
          yield* Fx.yieldNow()
          cleanupCompleted = true
        }),
    )

    const fiber = Fx.runFork(effect)
    await cleanupStarted
    const interrupted = fiber.interrupt()
    finishCleanup()
    const result = await interrupted

    expect(cleanupCompleted).toBe(true)
    expect(result._tag).toBe("Interrupted")
  })

  it("delivers pending interruption after async finalization of a typed failure", async () => {
    let startCleanup: () => void = () => {}
    const cleanupStarted = new Promise<void>((resolve) => {
      startCleanup = resolve
    })
    let finishCleanup: () => void = () => {}
    const cleanupCanFinish = new Promise<void>((resolve) => {
      finishCleanup = resolve
    })
    let cleanupCompleted = false

    const effect = Fx.ensuring(
      Fx.gen(function* () {
        return yield* Fx.err("typed failure")
      }),
      () =>
        Fx.gen(function* () {
          startCleanup()
          yield* Fx.promise(() => cleanupCanFinish)
          cleanupCompleted = true
        }),
    )

    const fiber = Fx.runFork(effect)
    await cleanupStarted
    const interrupted = fiber.interrupt()
    finishCleanup()
    const result = await interrupted

    expect(cleanupCompleted).toBe(true)
    expect(result._tag).toBe("Interrupted")
  })

  it("delivers pending interruption after async finalization of a defect", async () => {
    let startCleanup: () => void = () => {}
    const cleanupStarted = new Promise<void>((resolve) => {
      startCleanup = resolve
    })
    let finishCleanup: () => void = () => {}
    const cleanupCanFinish = new Promise<void>((resolve) => {
      finishCleanup = resolve
    })
    let cleanupCompleted = false

    const effect = Fx.ensuring(
      Fx.sync(() => {
        throw new Error("defect")
      }),
      () =>
        Fx.gen(function* () {
          startCleanup()
          yield* Fx.promise(() => cleanupCanFinish)
          cleanupCompleted = true
        }),
    )

    const fiber = Fx.runFork(effect)
    await cleanupStarted
    const interrupted = fiber.interrupt()
    finishCleanup()
    const result = await interrupted

    expect(cleanupCompleted).toBe(true)
    expect(result._tag).toBe("Interrupted")
  })

  it("keeps finalization defects ahead of pending interruption", async () => {
    let startCleanup: () => void = () => {}
    const cleanupStarted = new Promise<void>((resolve) => {
      startCleanup = resolve
    })
    let finishCleanup: () => void = () => {}
    const cleanupCanFinish = new Promise<void>((resolve) => {
      finishCleanup = resolve
    })
    const cleanupDefect = new Error("cleanup")

    const effect = Fx.ensuring(
      Fx.gen(function* () {
        return yield* Fx.err("typed failure")
      }),
      () =>
        Fx.gen(function* () {
          startCleanup()
          yield* Fx.promise(() => cleanupCanFinish)
          throw cleanupDefect
        }),
    )

    const fiber = Fx.runFork(effect)
    await cleanupStarted
    const interrupted = fiber.interrupt()
    finishCleanup()
    const result = await interrupted

    expect(result).toEqual(
      Exit.defect({
        _tag: "FinalizationDefect",
        originalExit: Exit.err("typed failure"),
        defects: [cleanupDefect],
      }),
    )
  })

  it("acquires, uses, and releases a synchronous resource with the use exit", () => {
    const resource = { id: 1 }
    let releasedResource: typeof resource | undefined
    let useExit: Exit.Exit<string, never> | undefined

    const result = Fx.runSync(
      Fx.acquireUseRelease(Fx.ok(resource), {
        use: (acquired) => Fx.sync(() => `resource-${acquired.id}`),
        release: (acquired, exit) =>
          Fx.sync(() => {
            releasedResource = acquired
            useExit = exit
          }),
      }),
    )

    expect(result).toEqual(Exit.ok("resource-1"))
    expect(releasedResource).toBe(resource)
    expect(useExit).toEqual(result)
  })

  it("releases once for typed failure and defects from use, but not failed acquisition", () => {
    const typedError = { reason: "use" }
    const useDefect = new Error("use defect")
    const observed: Exit.Exit<never, typeof typedError>[] = []

    const typedResult = Fx.runSync(
      Fx.acquireUseRelease(Fx.ok("resource"), {
        use: () => Fx.err(typedError),
        release: (_resource, exit) => Fx.sync(() => void observed.push(exit)),
      }),
    )

    const defectResult = Fx.runSync(
      Fx.acquireUseRelease(Fx.ok("resource"), {
        use: () => {
          throw useDefect
        },
        release: (_resource, exit) => Fx.sync(() => void observed.push(exit as Exit.Exit<never, typeof typedError>)),
      }),
    )

    const releaseAfterFailedAcquire = vi.fn<() => Fx.Fx<void>>()
    const acquisitionResult = Fx.runSync(
      Fx.acquireUseRelease(Fx.err("acquire" as const), {
        use: () => {
          throw new Error("use must not run")
        },
        release: releaseAfterFailedAcquire,
      }),
    )

    expect(typedResult).toEqual(Exit.err(typedError))
    expect(defectResult).toEqual(Exit.defect(useDefect))
    expect(observed).toHaveLength(2)
    const [typedExit, defectExit] = observed
    if (typedExit?._tag !== "Err") throw new Error(`expected Err, got ${typedExit?._tag}`)
    expect(typedExit.error).toBe(typedError)
    if (defectExit?._tag !== "Defect") throw new Error(`expected Defect, got ${defectExit?._tag}`)
    expect(defectExit.defect).toBe(useDefect)
    expect(acquisitionResult).toEqual(Exit.err("acquire"))
    expect(releaseAfterFailedAcquire).not.toHaveBeenCalled()
  })

  it("installs async release before interruption can be observed after acquisition", async () => {
    let signalUsing: () => void = () => {}
    const using = new Promise<void>((resolve) => {
      signalUsing = resolve
    })
    let releasedWith: Exit.Exit<never, never> | undefined

    const effect = Fx.acquireUseRelease(Fx.ok({ id: 1 }), {
      use: () => {
        signalUsing()
        return Fx.gen(function* () {
          yield* Fx.yieldNow()
          return yield* Fx.err(undefined as never)
        })
      },
      release: (_resource, exit) =>
        Fx.sync(() => {
          releasedWith = exit
        }),
    })

    const fiber = Fx.runFork(effect)
    await using
    const result = await fiber.interrupt()

    expect(result._tag).toBe("Interrupted")
    expect(releasedWith).toEqual(result)
  })

  it("does not release when acquisition defects", () => {
    const acquireDefect = new Error("acquire defect")
    const releaseAfterDefect = vi.fn<(resource: never, exit: Exit.Exit<never, never>) => Fx.Fx<void>>(() => {
      throw new Error("release must not run")
    })
    const defectResult = Fx.runSync(
      Fx.acquireUseRelease(
        Fx.sync((): never => {
          throw acquireDefect
        }),
        {
          use: () => {
            throw new Error("use must not run")
          },
          release: releaseAfterDefect,
        },
      ),
    )

    expect(defectResult).toEqual(Exit.defect(acquireDefect))
    expect(releaseAfterDefect).not.toHaveBeenCalled()
  })

  it("finishes acquisition and releases without running use when interrupted while acquiring", async () => {
    type Connection = { readonly id: number }
    const connecting = Promise.withResolvers<void>()
    const finish = Promise.withResolvers<Connection>()
    const use = vi.fn<(resource: Connection) => Fx.Fx<never>>(() => {
      throw new Error("use must not run")
    })
    const released: Array<{ readonly resource: Connection; readonly exit: Exit.Exit<never, never> }> = []

    const effect = Fx.acquireUseRelease(
      Fx.promise(() => {
        connecting.resolve()
        return finish.promise
      }),
      {
        use,
        release: (resource, exit) => Fx.sync(() => void released.push({ resource, exit })),
      },
    )

    const fiber = Fx.runFork(effect)
    await connecting.promise
    const interrupted = fiber.interrupt()
    finish.resolve({ id: 1 })
    const result = await interrupted

    expect(result).toEqual(Exit.interrupted(fiber.id))
    expect(use).not.toHaveBeenCalled()
    expect(released).toEqual([{ resource: { id: 1 }, exit: result }])
  })

  it("does not release when interrupted acquisition fails", async () => {
    const connecting = Promise.withResolvers<void>()
    const finish = Promise.withResolvers<never>()
    const use = vi.fn<() => Fx.Fx<never>>(() => {
      throw new Error("use must not run")
    })
    const release = vi.fn<() => Fx.Fx<void>>(() => {
      throw new Error("release must not run")
    })

    const effect = Fx.acquireUseRelease(
      Fx.tryPromise({
        try: () => {
          connecting.resolve()
          return finish.promise
        },
        catch: () => "refused" as const,
      }),
      { use, release },
    )

    const fiber = Fx.runFork(effect)
    await connecting.promise
    const interrupted = fiber.interrupt()
    finish.reject(new Error("connection refused"))
    const result = await interrupted

    expect(result).toEqual(Exit.interrupted(fiber.id))
    expect(use).not.toHaveBeenCalled()
    expect(release).not.toHaveBeenCalled()
  })

  it("reports cleanup failures as deterministic finalization defects", async () => {
    const original = { reason: "original" }
    const cleanupDefect = new Error("cleanup")

    const result = await Fx.runPromise(
      Fx.ensuring(
        Fx.gen(function* () {
          return yield* Fx.err(original)
        }),
        () => {
          throw cleanupDefect
        },
      ),
    )

    expect(result).toEqual(
      Exit.defect({
        _tag: "FinalizationDefect",
        originalExit: Exit.err(original),
        defects: [cleanupDefect],
      }),
    )
  })

  it("does not flatten an unbranded finalization defect lookalike", async () => {
    const lookalike = {
      _tag: "FinalizationDefect",
      originalExit: Exit.ok(undefined),
      defects: [],
    }

    const result = await Fx.runPromise(
      Fx.ensuring(
        Fx.sync(() => 1),
        () =>
          Fx.sync(() => {
            throw lookalike
          }),
      ),
    )

    expect(result).toEqual(
      Exit.defect({
        _tag: "FinalizationDefect",
        originalExit: Exit.ok(1),
        defects: [lookalike],
      }),
    )
  })
})

describe("Fx.acquireRelease", () => {
  type Connection = { readonly id: number }
  const Db = Service.tag<Connection>()("AcquireReleaseDb")
  const readId = Fx.gen(function* () {
    return (yield* Db).id
  })

  it("releases the resource with the graph run's exit when the run closes", () => {
    const events: string[] = []
    const DbLive = Layer.fx(
      Db,
      Fx.acquireRelease(
        Fx.sync(() => {
          events.push("acquire")
          return { id: 7 }
        }),
        (db, exit) => Fx.sync(() => void events.push(`release ${db.id} ${exit._tag}`)),
      ),
    )
    const failing = Fx.gen(function* () {
      yield* Db
      events.push("use")
      return yield* Fx.err("use failed" as const)
    })

    expect(Fx.runSync(Provide.layers(DbLive)(readId))).toEqual(Exit.ok(7))
    expect(Fx.runSync(Provide.layers(DbLive)(failing))).toEqual(Exit.err("use failed"))
    expect(events).toEqual(["acquire", "release 7 Ok", "acquire", "use", "release 7 Err"])
  })

  it("registers no release when acquisition fails", () => {
    const release = vi.fn<() => Fx.Fx<void>>(() => Fx.void)
    const DbLive = Layer.fx(Db, Fx.acquireRelease(Fx.err("refused" as const), release))

    expect(Fx.runSync(Provide.layers(DbLive)(readId))).toEqual(Exit.err("refused"))
    expect(release).not.toHaveBeenCalled()
  })

  it("finishes acquisition and releases when interrupted while acquiring", async () => {
    let connected: () => void = () => {}
    const connecting = new Promise<void>((resolve) => {
      connected = resolve
    })
    const finish = Promise.withResolvers<Connection>()
    const released: Connection[] = []
    const DbLive = Layer.fx(
      Db,
      Fx.acquireRelease(
        Fx.promise(() => {
          connected()
          return finish.promise
        }),
        (db) => Fx.sync(() => void released.push(db)),
      ),
    )

    const fiber = Fx.runFork(Provide.layers(DbLive)(readId))
    await connecting
    const interrupted = fiber.interrupt()
    finish.resolve({ id: 3 })

    expect((await interrupted)._tag).toBe("Interrupted")
    expect(released).toEqual([{ id: 3 }])
  })

  it("keeps log annotations made during acquisition", () => {
    const events: Log.Event[] = []
    const DbLive = Layer.fx(
      Db,
      Fx.acquireRelease(
        Fx.gen(function* () {
          yield* Log.annotate({ db: "primary" })
          return { id: 1 }
        }),
        () => Fx.void,
      ),
    )
    const program = Fx.gen(function* () {
      yield* Db
      yield* Log.info("query")
    })

    Fx.runSync(Provide.layers(DbLive, Log.layer({ log: (event) => events.push(event) }))(program))

    expect(events.map(({ message, fields }) => ({ message, fields }))).toEqual([
      { message: "query", fields: { db: "primary" } },
    ])
  })

  it("defects when no scope is provided", () => {
    const exit = Fx.runSync(Fx.acquireRelease(Fx.ok(1), () => Fx.void) as Fx.Fx<number>)

    expect(exit._tag).toBe("Defect")
  })
})
