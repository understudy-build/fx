import { dual } from "../shared/dual.ts"
import type { Err, Ok } from "../shared/type-utils.types.ts"

export type { Err, Ok } from "../shared/type-utils.types.ts"

// ============================================================================
// Exit Types - Flat 4-variant discriminated union
// ============================================================================

/**
 * Represents an unexpected thrown exception (defect) caught during Fx execution.
 */
export type Defect = {
  readonly _tag: "Defect"
  readonly defect: unknown
}

/**
 * Represents cooperative cancellation of a fiber before it produced a value.
 *
 * `fiberId` identifies the interrupted fiber. Interruption may be requested
 * explicitly with `Fiber.interrupt`, automatically when a parent fiber exits
 * with unfinished owned children, or by application adapters that connect
 * request aborts, deadlines, races, or shutdown to fiber interruption.
 *
 * Pending interruption is observed at cooperative runtime boundaries such as
 * `Fx.yieldNow` and interruptible asynchronous operations.
 */
export type Interrupted = {
  readonly _tag: "Interrupted"
  readonly fiberId: number
}

/**
 * Exit represents the outcome of an Fx computation.
 * A flat discriminated union that cleanly separates:
 * - `Ok<A>`: successful result with value of type A
 * - `Err<E>`: typed failure with error of type E
 * - `Defect`: unexpected thrown exception (defect)
 * - `Interrupted`: cooperative fiber interruption
 *
 * `Interrupted` is a terminal cancellation outcome. It is not a domain `Err`,
 * an unexpected `Defect`, or a successful `Ok`; consumers must decide the
 * appropriate cancellation policy at their execution boundary.
 *
 * @example
 * ```ts
 * const exit = Fx.runSync(computation)
 * switch (exit._tag) {
 *   case "Ok":      exit.value    // A
 *   case "Err":     exit.error    // E (clean!)
 *   case "Defect":  exit.defect   // unknown
 *   case "Interrupted": exit.fiberId // interrupted fiber identity
 * }
 * ```
 */
export type Exit<A, E> = Ok<A> | Err<E> | Defect | Interrupted

/**
 * Diagnostic payload produced when cleanup fails after an initiating computation exit.
 */
export type FinalizationDefect = {
  readonly _tag: "FinalizationDefect"
  readonly originalExit: Exit<unknown, unknown>
  readonly defects: ReadonlyArray<unknown>
}

// ============================================================================
// Constructors
// ============================================================================

/**
 * Create a successful Exit.
 */
export const ok = <A>(value: A): Ok<A> => ({ _tag: "Ok", value })

/**
 * Create a typed failure Exit.
 */
export const err = <E>(error: E): Err<E> => ({ _tag: "Err", error })

/**
 * Create a defect Exit from an unexpected thrown value.
 */
export const defect = (thrown: unknown): Defect => ({ _tag: "Defect", defect: thrown })

/**
 * Create an interrupted Exit for an already-cancelled fiber.
 *
 * This is a low-level constructor. Use `Fiber.interrupt` to request
 * interruption of a running fiber.
 */
export const interrupted = (fiberId: number): Interrupted => ({ _tag: "Interrupted", fiberId })

// ============================================================================
// Guards
// ============================================================================

/**
 * Check if an Exit is a successful result.
 */
export const isOk = <A, E>(exit: Exit<A, E>): exit is Ok<A> => exit._tag === "Ok"

/**
 * Check if an Exit is a typed failure.
 */
export const isErr = <A, E>(exit: Exit<A, E>): exit is Err<E> => exit._tag === "Err"

/**
 * Check if an Exit is an unexpected defect.
 */
export const isDefect = <A, E>(exit: Exit<A, E>): exit is Defect => exit._tag === "Defect"

/**
 * Check if an Exit is an interruption.
 */
export const isInterrupted = <A, E>(exit: Exit<A, E>): exit is Interrupted => exit._tag === "Interrupted"

// ============================================================================
// Match
// ============================================================================

/**
 * Handler functions for Exit.match. Each handler receives its variant's payload.
 */
type ExitMatchHandlers<A, E, R1, R2, R3, R4> = {
  readonly Ok: (value: A) => R1
  readonly Err: (error: E) => R2
  readonly Defect: (defect: unknown) => R3
  readonly Interrupted: (fiberId: number) => R4
}

/**
 * Pattern match on an Exit value.
 *
 * Each handler receives its variant's payload, and the result is the union of
 * the handler return types.
 *
 * The `Interrupted` handler is required so cancellation cannot silently fall
 * through as success, domain failure, or defect. HTTP handlers, queue workers,
 * races, and shutdown boundaries can each apply their own cancellation policy.
 *
 * @example
 * ```ts
 * // Data-first
 * Exit.match(exit, {
 *   Ok: (value) => `Success: ${value}`,
 *   Err: (error) => `Error: ${error}`,
 *   Defect: (defect) => `Defect: ${defect}`,
 *   Interrupted: (fiberId) => `Interrupted: ${fiberId}`,
 * })
 *
 * // Data-last (pipe)
 * pipe(exit, Exit.match({
 *   Ok: (value) => `Success: ${value}`,
 *   Err: (error) => `Error: ${error}`,
 *   Defect: (defect) => `Defect: ${defect}`,
 *   Interrupted: (fiberId) => `Interrupted: ${fiberId}`,
 * }))
 * ```
 */
export const match: {
  <A, E, R1, R2, R3, R4>(exit: Exit<A, E>, handlers: ExitMatchHandlers<A, E, R1, R2, R3, R4>): R1 | R2 | R3 | R4
  <A, E, R1, R2, R3, R4>(handlers: ExitMatchHandlers<A, E, R1, R2, R3, R4>): (exit: Exit<A, E>) => R1 | R2 | R3 | R4
} = dual(
  2,
  <A, E>(exit: Exit<A, E>, handlers: ExitMatchHandlers<A, E, unknown, unknown, unknown, unknown>): unknown => {
    switch (exit._tag) {
      case "Ok":
        return handlers.Ok(exit.value)
      case "Err":
        return handlers.Err(exit.error)
      case "Defect":
        return handlers.Defect(exit.defect)
      case "Interrupted":
        return handlers.Interrupted(exit.fiberId)
    }
  },
)

// ============================================================================
// Utility
// ============================================================================

/**
 * Extract the value from an Ok exit, or throw.
 * Useful for tests and scripts where you expect success.
 *
 * @throws The error for Err exits, the defect for Defect exits, or an Error for Interrupted exits
 */
export const getOrThrow = <A, E>(exit: Exit<A, E>): A => {
  switch (exit._tag) {
    case "Ok":
      return exit.value
    case "Err":
      // oxlint-disable-next-line only-throw-error -- E is intentionally generic and may be a non-Error domain value.
      throw exit.error
    case "Defect":
      throw exit.defect
    case "Interrupted":
      throw new Error(`Fiber ${exit.fiberId} interrupted.`)
  }
}
