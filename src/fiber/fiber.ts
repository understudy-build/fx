import type { Exit } from "../exit/exit.ts"
import { awaitFiber, getFiberStatus, interruptFiber, joinFiber } from "../fx/fx.runtime.ts"
import type { FiberStatus, RuntimeFiber } from "../fx/fx.runtime.ts"
import type { Fx } from "../fx/fx.types.ts"

/**
 * Public handle for a running Fx fiber.
 */
export type Fiber<A, E> = RuntimeFiber<A, E>

/**
 * Fiber lifecycle status.
 */
export type Status = FiberStatus

/**
 * Await a fiber and return its full Exit.
 *
 * @example
 * ```ts
 * const exit = yield* Fiber.await(fiber)
 * // => Exit<A, E>
 * ```
 */
export const await_ = <A, E>(fiber: Fiber<A, E>): Fx<Exit<A, E>> => awaitFiber(fiber)

/**
 * Join a fiber and resume with its success value.
 *
 * @example
 * ```ts
 * const value = yield* Fiber.join(fiber)
 * // => A
 * ```
 */
export const join = <A, E>(fiber: Fiber<A, E>): Fx<A, E> => joinFiber(fiber)

/**
 * Request cooperative interruption and wait for fiber completion.
 *
 * The request becomes an `Interrupted` exit when the target fiber reaches a
 * cooperative runtime boundary. The exit's `fiberId` identifies the target
 * fiber. Request-abort, deadline, race, and shutdown adapters can use this
 * operation to propagate cancellation into Fx.
 *
 * @example
 * ```ts
 * const exit = yield* Fiber.interrupt(fiber)
 * // => { _tag: "Interrupted", fiberId: fiber.id }
 * ```
 */
export const interrupt = <A, E>(fiber: Fiber<A, E>): Fx<Exit<A, E>> => interruptFiber(fiber)

/**
 * Read the current fiber status.
 *
 * @example
 * ```ts
 * const status = yield* Fiber.status(fiber)
 * // => "Running" | "Done" | "Interrupted"
 * ```
 */
export const status = (fiber: Fiber<unknown, unknown>): Fx<Status> => getFiberStatus(fiber)

export { await_ as await }
