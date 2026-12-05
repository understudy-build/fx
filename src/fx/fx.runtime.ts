import * as Context from "../context/context.ts"
import type { Context as ContextType } from "../context/context.ts"
import { ok as exitOk, err as exitErr, defect as exitDefect, interrupted as exitInterrupted } from "../exit/exit.ts"
import type { Exit, FinalizationDefect } from "../exit/exit.ts"
import { NoSuchElementError } from "../option/option.types.ts"
import { ok as resultOk } from "../result/result.ts"
import type { Result as ResultType } from "../result/result.types.ts"
import { asTag, resolveService } from "../service/service-resolution.ts"
import type { Tag as ServiceTag } from "../service/service.ts"
import { isFx, makeFx } from "./fx.make.ts"
import type { Fx, FxYield } from "./fx.types.ts"

/* oxlint-disable no-await-in-loop, typescript-eslint/no-unsafe-type-assertion, typescript-eslint/require-await -- The runtime driver crosses erased generator boundaries and must rehydrate typed success/error/runtime instruction channels. */

type Timing = {
  readonly label: string
  readonly startedAt: number
}

/**
 * Answer a service request that the current services do not contain, or
 * decline with `undefined` so the request defects as missing. The returned Fx
 * runs in the requesting frame, so lazily built providers see the same state.
 */
type ResolveMissing = (request: ServiceTag<unknown>) => Fx<unknown, unknown, unknown> | undefined

export type RuntimeState = {
  readonly services: ContextType<unknown>
  readonly resolveMissing: ResolveMissing | undefined
  readonly fiberId: number | undefined
  readonly fiber: InternalFiber<unknown, unknown> | undefined
  readonly loggers: ReadonlyArray<unknown>
  readonly logFields: Record<string, unknown>
  readonly timings: ReadonlyArray<Timing>
  readonly operationObservers: ReadonlyArray<unknown>
  readonly operations: ReadonlyArray<unknown>
  readonly tracer: unknown
  readonly currentSpan: unknown
  readonly currentLocalSpan: unknown
  readonly spanAttributes: Record<string, unknown>
  readonly spanLinks: ReadonlyArray<unknown>
  readonly interruptionMask: number
}

type Outcome<A, E> = {
  readonly exit: Exit<A, E>
  readonly state: RuntimeState
}

type PendingInterruption = {
  readonly fiberId: number
}

export type FiberStatus = "Running" | "Done" | "Interrupted"

export class AsyncBoundaryError extends Error {
  readonly _tag = "AsyncBoundaryError"

  constructor() {
    super("Fx.runSync cannot execute an Fx that performs asynchronous work.")
    this.name = "AsyncBoundaryError"
  }
}

export type RuntimeFiber<A, E> = {
  readonly id: number
  await(): Promise<Exit<A, E>>
  interrupt(): Promise<Exit<A, E>>
  status(): FiberStatus
}

type RuntimeStateHooks<A, E> = {
  readonly onExit?: (exit: Exit<A, E>, state: RuntimeState) => void
  readonly restore?: (parent: RuntimeState, nested: RuntimeState) => RuntimeState
}

type RunWithRuntimeStateInstruction<A, E> = RuntimeStateHooks<A, E> & {
  readonly _tag: "RunWithRuntimeState"
  readonly fx: Fx<A, E, unknown>
  readonly update: (state: RuntimeState) => RuntimeState
}

type CaptureExitInstruction<A, E> = {
  readonly _tag: "CaptureExit"
  readonly fx: Fx<A, E, unknown>
}

type ReplayExitInstruction = {
  readonly _tag: "ReplayExit"
  readonly exit: unknown
}

type GetRuntimeStateInstruction = {
  readonly _tag: "GetRuntimeState"
}

type UpdateRuntimeStateInstruction = {
  readonly _tag: "UpdateRuntimeState"
  readonly update: (state: RuntimeState) => RuntimeState
}

type ForkFiberInstruction<A, E> = {
  readonly _tag: "ForkFiber"
  readonly fx: Fx<A, E, unknown>
  readonly detached: boolean
}

type FiberStatusInstruction = {
  readonly _tag: "FiberStatus"
  readonly fiber: RuntimeFiber<unknown, unknown>
}

type YieldNowInstruction = {
  readonly _tag: "YieldNow"
}

type InterruptibleAsyncInstruction<A, E> = {
  readonly _tag: "InterruptibleAsync"
  readonly start: (state: RuntimeState) => Promise<ResultType<A, E>>
  readonly interrupt: () => void
}

export type RuntimeFinalizer = {
  readonly run: (exit: Exit<unknown, unknown>) => unknown
  readonly state?: RuntimeState
}

type RunLifecycleInstruction<A, E> = {
  readonly _tag: "RunLifecycle"
  readonly fx: Fx<A, E, unknown>
  readonly finalizers: ReadonlyArray<RuntimeFinalizer>
}

type FinalizerPlanStatus =
  | { readonly _tag: "Idle" }
  | { readonly _tag: "Running"; readonly pending: Promise<Exit<void, never>> }
  | { readonly _tag: "Done"; readonly exit: Exit<void, never> }

/**
 * A finalizer plan runs at most once, however many times its Fx is executed
 * (scope close is idempotent). Its status is shared by every execution.
 */
type FinalizerPlan = {
  status: FinalizerPlanStatus
  readonly onDone?: () => void
}

type RunFinalizersInstruction = {
  readonly _tag: "RunFinalizers"
  readonly originalExit: Exit<unknown, unknown>
  readonly finalizers: ReadonlyArray<RuntimeFinalizer>
  readonly plan: FinalizerPlan
}

type Instruction<A = unknown, E = unknown> =
  | RunWithRuntimeStateInstruction<A, E>
  | CaptureExitInstruction<A, E>
  | ReplayExitInstruction
  | GetRuntimeStateInstruction
  | UpdateRuntimeStateInstruction
  | ForkFiberInstruction<A, E>
  | FiberStatusInstruction
  | YieldNowInstruction
  | InterruptibleAsyncInstruction<A, E>
  | RunLifecycleInstruction<A, E>
  | RunFinalizersInstruction

const RuntimeInstructionTypeId: unique symbol = Symbol("@understudy-build/fx/RuntimeInstruction")

type RuntimeInstruction<A = unknown, E = unknown> = Instruction<A, E> & {
  readonly [RuntimeInstructionTypeId]: true
}

const isResultErr = (value: unknown): value is { readonly _tag: "Err"; readonly error: unknown } =>
  typeof value === "object" && value !== null && "_tag" in value && value._tag === "Err" && "error" in value

const isRuntimeInstruction = (value: unknown): value is RuntimeInstruction =>
  typeof value === "object" && value !== null && RuntimeInstructionTypeId in value

const initialState = (): RuntimeState => ({
  services: Context.empty(),
  resolveMissing: undefined,
  fiberId: undefined,
  fiber: undefined,
  loggers: [],
  logFields: {},
  timings: [],
  operationObservers: [],
  operations: [],
  tracer: undefined,
  currentSpan: undefined,
  currentLocalSpan: undefined,
  spanAttributes: {},
  spanLinks: [],
  interruptionMask: 0,
})

let fiberIdCounter = 0

const newFiberId = (): number => {
  fiberIdCounter += 1
  return fiberIdCounter
}

const sleep = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms)
  })

const noop = (): void => {}

const FinalizationDefectTypeId: unique symbol = Symbol("Fx.FinalizationDefect")

type RuntimeFinalizationDefect = FinalizationDefect & {
  readonly [FinalizationDefectTypeId]: true
}

const copyRuntimeState = (state: RuntimeState): RuntimeState => ({
  ...state,
  loggers: [...state.loggers],
  logFields: { ...state.logFields },
  timings: [...state.timings],
  operationObservers: [...state.operationObservers],
  operations: [...state.operations],
  currentLocalSpan: undefined,
  spanAttributes: { ...state.spanAttributes },
  spanLinks: [...state.spanLinks],
})

const isFinalizationDefect = (value: unknown): value is FinalizationDefect =>
  typeof value === "object" &&
  value !== null &&
  FinalizationDefectTypeId in value &&
  value[FinalizationDefectTypeId] === true &&
  "_tag" in value &&
  value._tag === "FinalizationDefect" &&
  "defects" in value &&
  Array.isArray(value.defects)

class InternalFiber<A, E> implements RuntimeFiber<A, E> {
  readonly id: number
  readonly children = new Set<InternalFiber<unknown, unknown>>()
  private readonly interruptors = new Set<() => void>()
  private readonly promise: Promise<Exit<A, E>>
  private exit: Exit<A, E> | undefined
  private pendingInterruptions = 0

  constructor(fx: Fx<A, E, unknown>, inheritedState: RuntimeState) {
    this.id = newFiberId()
    this.promise = this.run(fx, inheritedState)
  }

  status(): FiberStatus {
    if (this.exit !== undefined) {
      return this.exit._tag === "Interrupted" ? "Interrupted" : "Done"
    }
    return this.getPendingInterruption() === undefined ? "Running" : "Interrupted"
  }

  await(): Promise<Exit<A, E>> {
    return this.promise
  }

  async interrupt(): Promise<Exit<A, E>> {
    if (this.exit !== undefined) {
      return this.exit
    }

    this.pendingInterruptions += 1
    for (const interruptor of this.interruptors) {
      try {
        interruptor()
      } catch {
        // Interruption is best-effort; one failing hook must not block shutdown.
      }
    }
    await Promise.all([...this.children].map((child) => child.interrupt()))
    return this.promise
  }

  addInterruptor(interruptor: () => void): () => void {
    this.interruptors.add(interruptor)
    return () => {
      this.interruptors.delete(interruptor)
    }
  }

  getPendingInterruption(): PendingInterruption | undefined {
    return this.pendingInterruptions === 0 ? undefined : { fiberId: this.id }
  }

  acknowledgeInterruption(): boolean {
    if (this.pendingInterruptions === 0) {
      return false
    }

    this.pendingInterruptions -= 1
    return true
  }

  async interruptChildren(): Promise<ReadonlyArray<Exit<unknown, unknown>>> {
    if (this.children.size === 0) {
      return []
    }

    const exits = await Promise.all([...this.children].map((child) => child.interrupt()))
    this.children.clear()
    return exits
  }

  private async run(fx: Fx<A, E, unknown>, inheritedState: RuntimeState): Promise<Exit<A, E>> {
    await Promise.resolve()

    const state: RuntimeState = {
      ...copyRuntimeState(inheritedState),
      fiberId: this.id,
      fiber: this as InternalFiber<unknown, unknown>,
    }

    const outcome = await drainAsync(interpret(fx, state))
    await this.interruptChildren()
    const interruption = this.getPendingInterruption()
    const exit =
      interruption === undefined || (outcome.exit._tag === "Defect" && isFinalizationDefect(outcome.exit.defect))
        ? outcome.exit
        : exitInterrupted(interruption.fiberId)
    this.exit = exit
    return exit
  }
}

const fork = <A, E>(fx: Fx<A, E, unknown>, state: RuntimeState, detached: boolean): InternalFiber<A, E> => {
  const child = new InternalFiber(fx, state)
  if (!detached) {
    state.fiber?.children.add(child as InternalFiber<unknown, unknown>)
  }
  return child
}

const shouldInterrupt = (state: RuntimeState): boolean =>
  state.interruptionMask === 0 && state.fiber?.getPendingInterruption() !== undefined

const pendingInterruptedExit = <A, E>(state: RuntimeState): Exit<A, E> | undefined => {
  const interruption = state.fiber?.getPendingInterruption()
  return interruption === undefined ? undefined : exitInterrupted(interruption.fiberId)
}

const currentInterruptedExit = <A, E>(state: RuntimeState): Outcome<A, E> => ({
  exit: pendingInterruptedExit(state) ?? exitInterrupted(state.fiberId ?? 0),
  state,
})

export const mergeRuntimeServices =
  <R>(ctx: ContextType<R>) =>
  (state: RuntimeState): RuntimeState => ({
    ...state,
    services: Context.merge(state.services, ctx),
  })

/** Try `resolve` first for missing services, then whatever the enclosing frame installed. */
export const resolveMissingWith =
  (resolve: ResolveMissing) =>
  (state: RuntimeState): RuntimeState => ({
    ...state,
    resolveMissing: (request) => resolve(request) ?? state.resolveMissing?.(request),
  })

export const setRuntimeTracer =
  (tracer: unknown) =>
  (state: RuntimeState): RuntimeState => ({
    ...state,
    tracer,
  })

/** An Fx that yields one instruction to the interpreter and returns what it answers. */
const instructionFx = <A, E, R = never>(instruction: Instruction): Fx<A, E, R> =>
  makeFx<A, E, R>(function* () {
    const marked = {
      ...instruction,
      [RuntimeInstructionTypeId]: true,
    } as RuntimeInstruction

    return (yield marked as unknown as FxYield<E, R>) as A
  })

export function withRuntimeState<A, E, R>(
  fx: Fx<A, E, R>,
  update: (state: RuntimeState) => RuntimeState,
  hooks: RuntimeStateHooks<A, E> = {},
): Fx<A, E, R> {
  const instruction: RunWithRuntimeStateInstruction<A, E> = {
    _tag: "RunWithRuntimeState",
    fx: fx as Fx<A, E, unknown>,
    update,
    ...hooks,
  }

  return instructionFx<A, E, R>(instruction as Instruction)
}

/** Run `fx` with interruption masked; state changes it makes, such as log annotations, persist. */
export const uninterruptible = <A, E, R>(fx: Fx<A, E, R>): Fx<A, E, R> =>
  withRuntimeState(fx, (state) => ({ ...state, interruptionMask: state.interruptionMask + 1 }), {
    restore: (parent, nested) => ({ ...nested, interruptionMask: parent.interruptionMask }),
  })

export const getRuntimeState = (): Fx<RuntimeState> => instructionFx<RuntimeState, never>({ _tag: "GetRuntimeState" })

export const updateRuntimeState = (update: (state: RuntimeState) => RuntimeState): Fx<void> =>
  instructionFx<void, never>({ _tag: "UpdateRuntimeState", update })

export function captureExit<A, E, R>(fx: Fx<A, E, R>): Fx<Exit<A, E>, never, R> {
  const instruction: CaptureExitInstruction<A, E> = {
    _tag: "CaptureExit",
    fx: fx as Fx<A, E, unknown>,
  }

  return instructionFx<Exit<A, E>, never, R>(instruction)
}

export const replayExit = <A, E>(exit: Exit<A, E>): Fx<A, E> =>
  instructionFx<A, E>({
    _tag: "ReplayExit",
    exit,
  })

export const forkFiber = <A, E, R>(fx: Fx<A, E, R>, detached: boolean): Fx<RuntimeFiber<A, E>> =>
  instructionFx<RuntimeFiber<A, E>, never>({
    _tag: "ForkFiber",
    fx: fx as Fx<A, E, unknown>,
    detached,
  })

export const awaitExit = <A, E>(getExit: () => Exit<A, E> | Promise<Exit<A, E>>): Fx<Exit<A, E>> =>
  interruptibleAsync(async () => resultOk(await getExit()), noop)

export const awaitFiber = <A, E>(fiber: RuntimeFiber<A, E>): Fx<Exit<A, E>> => awaitExit(() => fiber.await())

export const joinFiber = <A, E>(fiber: RuntimeFiber<A, E>): Fx<A, E> =>
  makeFx(function* () {
    return yield* replayExit(yield* awaitFiber(fiber))
  })

export const interruptFiber = <A, E>(fiber: RuntimeFiber<A, E>): Fx<Exit<A, E>> => awaitExit(() => fiber.interrupt())

export const getFiberStatus = (fiber: RuntimeFiber<unknown, unknown>): Fx<FiberStatus> =>
  instructionFx<FiberStatus, never>({
    _tag: "FiberStatus",
    fiber,
  })

export const yieldNow = (): Fx<void> =>
  instructionFx<void, never>({
    _tag: "YieldNow",
  })

export const interruptibleAsync = <A, E>(
  start: (state: RuntimeState) => Promise<ResultType<A, E>>,
  interrupt: () => void,
): Fx<A, E> =>
  instructionFx<A, E>({
    _tag: "InterruptibleAsync",
    start,
    interrupt,
  })

export function runLifecycle<A, E, R>(fx: Fx<A, E, R>, finalizer: RuntimeFinalizer): Fx<A, E, R> {
  const instruction: RunLifecycleInstruction<A, E> = {
    _tag: "RunLifecycle",
    fx: fx as Fx<A, E, unknown>,
    finalizers: [finalizer],
  }

  return instructionFx<A, E, R>(instruction)
}

export function runFinalizers(
  originalExit: Exit<unknown, unknown>,
  finalizers: ReadonlyArray<RuntimeFinalizer>,
  onDone?: () => void,
): Fx<void> {
  const plan: FinalizerPlan = { status: { _tag: "Idle" }, ...(onDone === undefined ? {} : { onDone }) }
  const instruction: RunFinalizersInstruction = {
    _tag: "RunFinalizers",
    originalExit,
    finalizers,
    plan,
  }

  return instructionFx<void, never>(instruction)
}

const toFailure = <E>(yielded: unknown): E => {
  if (yielded instanceof NoSuchElementError) {
    return yielded as E
  }

  if (isResultErr(yielded)) {
    return yielded.error as E
  }

  return yielded as E
}

const finalizationDefect = (
  originalExit: Exit<unknown, unknown>,
  defects: ReadonlyArray<unknown>,
): FinalizationDefect => {
  const defect = {
    _tag: "FinalizationDefect",
    originalExit,
    defects,
  } as RuntimeFinalizationDefect
  Object.defineProperty(defect, FinalizationDefectTypeId, { value: true })
  return defect
}

const finalizerProtocolDefect = (message: string): Error => new Error(`Finalizer protocol defect: ${message}`)

const maskedFinalizerState = (state: RuntimeState, captured: RuntimeState | undefined): RuntimeState => ({
  ...(captured ?? state),
  fiberId: state.fiberId,
  fiber: state.fiber,
  interruptionMask: state.interruptionMask + 1,
})

/** Defects contributed by one finalizer's exit; empty when it completed cleanly. */
const finalizerDefects = (exit: Exit<unknown, unknown>): ReadonlyArray<unknown> => {
  switch (exit._tag) {
    case "Ok":
      return []
    case "Defect":
      return isFinalizationDefect(exit.defect) ? exit.defect.defects : [exit.defect]
    case "Err":
      return [finalizerProtocolDefect("finalizer produced a typed failure")]
    case "Interrupted":
      return [finalizerProtocolDefect("finalizer was interrupted while cleanup was masked")]
  }
}

const capture = <A, E>(nested: Outcome<A, E>): Outcome<Exit<A, E>, never> => {
  if (nested.exit._tag === "Interrupted" && nested.state.fiberId === nested.exit.fiberId) {
    // Acknowledge only the request represented by this captured exit. Any
    // later request remains pending on the fiber.
    nested.state.fiber?.acknowledgeInterruption()
  }

  return {
    exit: exitOk(nested.exit),
    state: nested.state,
  }
}

const replay = <A, E>(value: unknown, state: RuntimeState): Outcome<A, E> => {
  if (typeof value !== "object" || value === null || !("_tag" in value)) {
    return { exit: exitDefect(new TypeError("Fx.fromExit received an invalid Exit value.")), state }
  }

  switch (value._tag) {
    case "Ok":
      return "value" in value
        ? { exit: exitOk(value.value as A), state }
        : { exit: exitDefect(new TypeError("Fx.fromExit received an invalid Ok exit.")), state }
    case "Err":
      return "error" in value
        ? { exit: exitErr(value.error as E), state }
        : { exit: exitDefect(new TypeError("Fx.fromExit received an invalid Err exit.")), state }
    case "Defect":
      return "defect" in value
        ? { exit: exitDefect(value.defect), state }
        : { exit: exitDefect(new TypeError("Fx.fromExit received an invalid Defect exit.")), state }
    case "Interrupted":
      return "fiberId" in value && typeof value.fiberId === "number"
        ? { exit: exitInterrupted(value.fiberId), state }
        : { exit: exitDefect(new TypeError("Fx.fromExit received an invalid Interrupted exit.")), state }
    default:
      return { exit: exitDefect(new TypeError(`Fx.fromExit received unknown Exit tag: ${String(value._tag)}`)), state }
  }
}

// ============================================================================
// Interpreter
// ============================================================================

/**
 * The single request an interpreter program can make of its terminal: suspend
 * until a Promise settles. `start` is lazy so the synchronous terminal can
 * refuse without ever starting the asynchronous work.
 */
type Suspend<T = unknown> = {
  readonly _tag: "Suspend"
  readonly start: () => Promise<T>
}

type Program<A, E> = Generator<Suspend, Outcome<A, E>, unknown>

function* suspend<T>(start: () => Promise<T>): Generator<Suspend, T, unknown> {
  return (yield { _tag: "Suspend", start }) as T
}

/** Run every finalizer in order under an interruption mask; collect their defects. */
function* finalize(
  finalizers: ReadonlyArray<RuntimeFinalizer>,
  originalExit: Exit<unknown, unknown>,
  state: RuntimeState,
): Generator<Suspend, ReadonlyArray<unknown>, unknown> {
  const defects: unknown[] = []
  for (const finalizer of finalizers) {
    try {
      const fx = finalizer.run(originalExit)
      if (!isFx(fx)) {
        defects.push(finalizerProtocolDefect("callback did not return an Fx"))
        continue
      }
      const outcome = yield* interpret(fx, maskedFinalizerState(state, finalizer.state))
      defects.push(...finalizerDefects(outcome.exit))
    } catch (cause) {
      defects.push(cause)
    }
  }
  return defects
}

const interruptible = async <A, E>(
  instruction: InterruptibleAsyncInstruction<A, E>,
  state: RuntimeState,
): Promise<Outcome<A, E>> => {
  const fiber = state.interruptionMask > 0 ? undefined : state.fiber
  if (fiber === undefined) {
    try {
      const result = await instruction.start(state)
      return { exit: result._tag === "Ok" ? exitOk(result.value) : exitErr(result.error), state }
    } catch (cause) {
      return { exit: exitDefect(cause), state }
    }
  }

  let unregister = noop
  let interrupted = false

  const interruptedPromise = new Promise<"Interrupted">((resolve) => {
    unregister = fiber.addInterruptor(() => {
      if (interrupted) return
      interrupted = true
      try {
        instruction.interrupt()
      } catch {
        // Interruption hooks are best-effort and cannot fail the fiber.
      }
      resolve("Interrupted")
    })
  })

  const resultPromise = Promise.resolve()
    .then(() => instruction.start(state))
    .then((result) => ({ _tag: "Result" as const, result }))
    .catch((cause: unknown) => ({ _tag: "Defect" as const, cause }))

  try {
    const winner = await Promise.race([resultPromise, interruptedPromise])

    if (winner === "Interrupted" || shouldInterrupt(state)) {
      return currentInterruptedExit(state)
    }

    if (winner._tag === "Defect") {
      return { exit: exitDefect(winner.cause), state }
    }

    return {
      exit: winner.result._tag === "Ok" ? exitOk(winner.result.value) : exitErr(winner.result.error),
      state,
    }
  } finally {
    unregister()
  }
}

/**
 * Perform one runtime instruction. Nested effects run through `interpret`
 * and inherently asynchronous work goes through `suspend`, so the same body
 * serves both terminals.
 */
function* perform<A, E>(instruction: RuntimeInstruction<A, E>, state: RuntimeState): Program<A, E> {
  // Lifecycle instructions must still run their finalizers under a pending
  // interruption; every other instruction observes it immediately.
  if (instruction._tag !== "RunLifecycle" && instruction._tag !== "RunFinalizers" && shouldInterrupt(state)) {
    return currentInterruptedExit(state)
  }

  switch (instruction._tag) {
    case "RunLifecycle": {
      const body = shouldInterrupt(state)
        ? currentInterruptedExit<A, E>(state)
        : yield* interpret(instruction.fx, state)
      const defects = yield* finalize(instruction.finalizers, body.exit, body.state)
      const exit =
        defects.length > 0
          ? exitDefect(finalizationDefect(body.exit, defects))
          : shouldInterrupt(body.state)
            ? currentInterruptedExit<A, E>(body.state).exit
            : body.exit
      return { exit, state: body.state }
    }

    case "RunFinalizers": {
      const plan = instruction.plan
      if (plan.status._tag === "Done") {
        return { exit: plan.status.exit as Exit<A, E>, state }
      }
      if (plan.status._tag === "Running") {
        // Another fiber is already running this plan; observe its outcome.
        const pending = plan.status.pending
        return { exit: (yield* suspend(() => pending)) as Exit<A, E>, state }
      }
      let settle!: (exit: Exit<void, never>) => void
      plan.status = {
        _tag: "Running",
        pending: new Promise((resolve) => {
          settle = resolve
        }),
      }
      const defects = yield* finalize(instruction.finalizers, instruction.originalExit, state)
      const exit: Exit<void, never> =
        defects.length === 0 ? exitOk(undefined) : exitDefect(finalizationDefect(instruction.originalExit, defects))
      plan.status = { _tag: "Done", exit }
      settle(exit)
      plan.onDone?.()
      return { exit: exit as Exit<A, E>, state }
    }

    case "RunWithRuntimeState": {
      const nested = yield* interpret(instruction.fx, instruction.update(state))
      instruction.onExit?.(nested.exit, nested.state)
      return { exit: nested.exit, state: instruction.restore?.(state, nested.state) ?? state }
    }

    case "CaptureExit": {
      const nested = yield* interpret(instruction.fx, state)
      const observed =
        nested.exit._tag === "Ok" && shouldInterrupt(nested.state) ? currentInterruptedExit<A, E>(nested.state) : nested
      return capture(observed) as unknown as Outcome<A, E>
    }

    case "ReplayExit":
      return replay(instruction.exit, state)

    case "GetRuntimeState":
      return { exit: exitOk(state as A), state }

    case "UpdateRuntimeState":
      return { exit: exitOk(undefined as A), state: instruction.update(state) }

    case "FiberStatus":
      return { exit: exitOk(instruction.fiber.status() as A), state }

    case "ForkFiber": {
      const child = yield* suspend(async () => fork(instruction.fx, state, instruction.detached))
      return { exit: exitOk(child as A), state }
    }

    case "YieldNow":
      yield* suspend(() => sleep(0))
      return shouldInterrupt(state) ? currentInterruptedExit(state) : { exit: exitOk(undefined as A), state }

    case "InterruptibleAsync":
      return yield* suspend(() => interruptible(instruction, state))
  }
}

/** Ask the frame's `resolveMissing` for a service the services do not hold; defect when it declines. */
function* resolveMissing(request: ServiceTag<unknown>, error: unknown, state: RuntimeState): Program<unknown, unknown> {
  const fallback = state.resolveMissing?.(request)
  return fallback === undefined ? { exit: exitDefect(error), state } : yield* interpret(fallback, state)
}

/**
 * Drive one Fx to completion as a resumable program. Everything except
 * Promise suspension is decided here, once, for both terminals.
 *
 * When the program stops early (typed failure, defect, interruption) the
 * generator is closed, so its `finally` blocks run with the same contract as
 * `Fx.ensuring` finalizers: effects they delegate to are interpreted, pending
 * interruption is masked, and anything they fail with becomes a
 * `FinalizationDefect` around the exit that stopped the program.
 */
function* interpret<A, E>(fx: Fx<A, E, unknown>, state: RuntimeState): Program<A, E> {
  let currentState = state
  let settled: Exit<A, E> | undefined
  const closeDefects: unknown[] = []

  try {
    const iterator = fx[Symbol.iterator]()
    const close = (exit: Exit<unknown, unknown>) => {
      if (settled === undefined) {
        settled = exit as Exit<A, E>
        currentState = { ...currentState, interruptionMask: currentState.interruptionMask + 1 }
      } else {
        closeDefects.push(...finalizerDefects(exit))
      }
      return iterator.return(undefined as never)
    }
    let result = iterator.next()

    while (result.done !== true) {
      const yielded = result.value as unknown

      if (isRuntimeInstruction(yielded)) {
        const nested = yield* perform(yielded as RuntimeInstruction<unknown, E>, currentState)
        currentState = nested.state
        result = nested.exit._tag === "Ok" ? iterator.next(nested.exit.value) : close(nested.exit)
        continue
      }

      if (settled === undefined && shouldInterrupt(currentState)) {
        result = close(currentInterruptedExit<unknown, E>(currentState).exit)
        continue
      }

      const serviceRequest = asTag(yielded)
      if (serviceRequest !== undefined) {
        const service = resolveService(currentState.services, yielded)
        if (service?._tag === "Missing") {
          const nested = yield* resolveMissing(serviceRequest, service.error, currentState)
          currentState = nested.state
          result = nested.exit._tag === "Ok" ? iterator.next(nested.exit.value) : close(nested.exit)
          continue
        }
        result = iterator.next(service?.value)
        continue
      }

      result = close(exitErr(toFailure<E>(yielded)))
    }

    if (settled === undefined) return { exit: exitOk(result.value as A), state: currentState }
    return {
      exit: closeDefects.length === 0 ? settled : exitDefect(finalizationDefect(settled, closeDefects)),
      state: { ...currentState, interruptionMask: currentState.interruptionMask - 1 },
    }
  } catch (thrown) {
    if (settled === undefined) return { exit: exitDefect(thrown), state: currentState }
    return {
      exit: exitDefect(finalizationDefect(settled, [...closeDefects, thrown])),
      state: { ...currentState, interruptionMask: currentState.interruptionMask - 1 },
    }
  }
}

// ============================================================================
// Terminals
// ============================================================================

/**
 * The synchronous terminal never starts suspended work. It throws the boundary
 * error into the program at the suspension point, so the defect surfaces in
 * the frame that suspended and enclosing lifecycles still run their finalizers.
 */
const drainSync = <A, E>(program: Program<A, E>): Outcome<A, E> => {
  let step = program.next()
  while (step.done !== true) {
    step = program.throw(new AsyncBoundaryError())
  }
  return step.value
}

const drainAsync = async <A, E>(program: Program<A, E>): Promise<Outcome<A, E>> => {
  let step = program.next()
  while (step.done !== true) {
    step = program.next(await step.value.start())
  }
  return step.value
}

export function runSync<A, E>(fx: Fx<A, E>): Exit<A, E> {
  return drainSync(interpret(fx, initialState())).exit
}

export type RunOptions = {
  /** Aborting interrupts the run; an already aborted signal never starts it. */
  readonly signal?: AbortSignal
}

type Awaitable<A, E> = {
  await(): Promise<Exit<A, E>>
  interrupt(): Promise<unknown>
}

/** Await the fiber `start` forks; aborting the signal interrupts it, and an aborted signal never starts it. */
export async function awaitRun<A, E>(start: () => Awaitable<A, E>, options?: RunOptions): Promise<Exit<A, E>> {
  const signal = options?.signal
  const fiber = signal?.aborted === true ? refusedFiber<A, E>() : start()
  const abort = () => {
    void fiber.interrupt()
  }
  signal?.addEventListener("abort", abort, { once: true })
  try {
    return await fiber.await()
  } finally {
    signal?.removeEventListener("abort", abort)
  }
}

export function runPromise<A, E>(fx: Fx<A, E>, options?: RunOptions): Promise<Exit<A, E>> {
  return awaitRun(() => runFork(fx), options)
}

export function runFork<A, E>(fx: Fx<A, E>): RuntimeFiber<A, E> {
  return fork(fx, initialState(), true)
}

/** Start an independent root, retaining only application-wide configuration. */
export function runRoot<A, E>(fx: Fx<A, E, unknown>, shared: RuntimeState): RuntimeFiber<A, E> {
  return fork(
    fx,
    {
      ...initialState(),
      services: shared.services,
      loggers: shared.loggers,
      operationObservers: shared.operationObservers,
      tracer: shared.tracer,
    },
    true,
  )
}

/** A refused execution has an identity but never evaluates its effect. */
export function refusedFiber<A, E>(): RuntimeFiber<A, E> {
  const id = newFiberId()
  const exit = exitInterrupted(id)
  const pending = Promise.resolve(exit)
  return { id, await: () => pending, interrupt: () => pending, status: () => "Interrupted" }
}

/** Join owned children before releasing resources they may still use. */
export const closeChildren = (): Fx<void> =>
  interruptibleAsync(async (state) => {
    const exits = (await state.fiber?.interruptChildren()) ?? []
    const defects = exits.filter((exit) => exit._tag === "Defect").map((exit) => exit.defect)
    if (defects.length > 0) throw finalizationDefect(exitOk(undefined), defects)
    return { _tag: "Ok", value: undefined } as ResultType<void, never>
  }, noop)
