import type { Input } from "../duration/duration.ts"
import { ok } from "../exit/exit.ts"
import type { Exit } from "../exit/exit.ts"
import type { Fiber } from "../fiber/fiber.ts"
import { makeFx } from "../fx/fx.make.ts"
import {
  awaitRun,
  closeChildren,
  getRuntimeState,
  interruptibleAsync,
  refusedFiber,
  runFork,
  runLifecycle,
  runRoot,
} from "../fx/fx.runtime.ts"
import type { RunOptions, RuntimeState } from "../fx/fx.runtime.ts"
import type { Fx } from "../fx/fx.types.ts"
import { buildLayer } from "../layer/layer.internal.ts"
import type { Layer } from "../layer/layer.types.ts"
import { error as logError } from "../log/log.ts"
import { make as makeScope } from "../scope/scope.ts"
import { drainMillis } from "./runtime.internal.ts"

export type { RunOptions }
export type CloseOptions = { readonly drain?: Input }

/** An owned, reusable service graph. Each run starts an isolated root fiber. */
export type Runtime<R> = {
  runPromise<A, E, Needed extends R>(fx: Fx<A, E, Needed>, options?: RunOptions): Promise<Exit<A, E>>
  runFork<A, E, Needed extends R>(fx: Fx<A, E, Needed>): Fiber<A, E>
  close(options?: CloseOptions): Promise<void>
}

type Phase =
  | { readonly _tag: "Open" }
  | { readonly _tag: "Draining"; readonly deadline: number }
  | { readonly _tag: "Closing" }
  | { readonly _tag: "Closed" }

/** Build a closed graph once. Failed startup releases every partial acquisition. */
export function open<R, E>(layer: Layer<R, E>): Promise<Exit<Runtime<R>, E>> {
  const ready = Promise.withResolvers<Exit<Runtime<R>, E>>()
  const scope = makeScope()
  const roots = new Set<Fiber<unknown, unknown>>()
  let phase: Phase = { _tag: "Open" }
  let closing: Promise<void> | undefined

  function instance(shared: RuntimeState): Runtime<R> {
    const runtime: Runtime<R> = {
      runFork(fx) {
        if (phase._tag === "Draining" && performance.now() >= phase.deadline) phase = { _tag: "Closing" }
        if (phase._tag === "Closing" || phase._tag === "Closed") return refusedFiber()
        const fiber = runRoot(runLifecycle(fx, { run: closeChildren }), shared)
        roots.add(fiber)
        void fiber.await().finally(() => {
          roots.delete(fiber)
        })
        return fiber
      },
      runPromise(fx, options) {
        return awaitRun(() => runtime.runFork(fx), options)
      },
      close(options) {
        if (closing !== undefined) return closing
        let drain: number
        try {
          drain = drainMillis(options?.drain)
        } catch (cause) {
          // oxlint-disable-next-line prefer-promise-reject-errors -- Preserve the Duration error exactly.
          return Promise.reject(cause)
        }
        phase = drain === 0 ? { _tag: "Closing" } : { _tag: "Draining", deadline: performance.now() + drain }
        closing = (async () => {
          // A full grace period also admits requests the server already accepted.
          while (phase._tag === "Draining") {
            const remaining = phase.deadline - performance.now()
            if (remaining <= 0) break
            // oxlint-disable-next-line no-await-in-loop -- Long durations use sequential bounded timer intervals.
            await new Promise<void>((resolve) => {
              setTimeout(resolve, Math.min(remaining, 2_147_483_647))
            })
          }
          phase = { _tag: "Closing" }
          const exits = await Promise.all([...roots].map((fiber) => fiber.interrupt()))
          const rootExit = await owner.interrupt()
          await Promise.all(
            [...exits, rootExit]
              .filter((exit) => exit._tag === "Defect")
              .map((exit) => runRoot(logError("Runtime cleanup failed", { cause: exit.defect }), shared).await()),
          )
          phase = { _tag: "Closed" }
        })()
        return closing
      },
    }
    return runtime
  }

  const body = makeFx<never, E>(function* () {
    const services = yield* buildLayer(layer, scope)
    const state = yield* getRuntimeState()
    ready.resolve(ok(instance({ ...state, services })))
    return yield* interruptibleAsync<never, never>(
      () => new Promise(() => {}),
      () => {},
    )
  })
  const owner = runFork(
    runLifecycle(body, {
      run: (exit) => runLifecycle(closeChildren(), { run: () => scope.close(exit) }),
    }),
  )
  void owner.await().then((exit) => {
    if (exit._tag !== "Ok") ready.resolve(exit)
    return undefined
  })
  return ready.promise
}
