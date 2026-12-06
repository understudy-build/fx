import type { Snapshot } from "./worker.types.ts"

type SerializedError = {
  readonly name: string
  readonly message: string
  readonly stack?: string
}

export function serializeCause(cause: unknown): unknown {
  if (cause instanceof Error) {
    return {
      name: cause.name,
      message: cause.message,
      ...(cause.stack === undefined ? {} : { stack: cause.stack }),
    } satisfies SerializedError
  }
  return cause
}

export function messageOf(cause: unknown, fallback: string): string {
  if (typeof cause === "object" && cause !== null && "message" in cause && typeof cause.message === "string") {
    return cause.message
  }
  return fallback
}

// ============================================================================
// Wire messages
// ============================================================================

export type MainToWorker =
  | { readonly type: "init"; readonly cancelFlag?: Int32Array<SharedArrayBuffer> }
  | {
      readonly type: "run"
      readonly runId: number
      readonly taskId: number
      readonly source?: string
      readonly input: unknown
      readonly runtime: Snapshot
    }
  | {
      readonly type: "call"
      readonly runId: number
      readonly name: string
      readonly input: unknown
      readonly runtime: Snapshot
    }
  | {
      readonly type: "stream"
      readonly runId: number
      readonly name: string
      readonly input: unknown
      readonly runtime: Snapshot
      readonly credits: number
    }
  | { readonly type: "pull"; readonly runId: number; readonly credits: number }
  | { readonly type: "cancel"; readonly runId: number }
  | { readonly type: "shutdown" }

export type WorkerToMain =
  | { readonly type: "ready" }
  | { readonly type: "init_error"; readonly cause: unknown }
  | { readonly type: "done"; readonly runId: number; readonly value: unknown }
  | { readonly type: "fail"; readonly runId: number; readonly error: unknown }
  | { readonly type: "throw"; readonly runId: number; readonly cause: unknown }
  | { readonly type: "clone_error"; readonly runId: number; readonly message: string; readonly cause: unknown }
  | { readonly type: "cancelled"; readonly runId: number }
  | { readonly type: "chunk"; readonly runId: number; readonly items: ReadonlyArray<unknown> }
  | { readonly type: "stream_end"; readonly runId: number }
  | { readonly type: "shutdown_done" }

export function isWorkerToMain(value: unknown): value is WorkerToMain {
  return typeof value === "object" && value !== null && "type" in value && typeof value.type === "string"
}

// ============================================================================
// Self-contained generic inline worker script (Node + Web)
// ============================================================================

const SHARED_INLINE_BODY = `
const __fxFns = new Map();
const __fxControllers = new Map();
let __fxCancelFlag = undefined;

class __FxWorkerFailure {
  constructor(error) {
    this.error = error;
  }
}

class __FxWorkerTransfer {
  constructor(value, buffers) {
    this.value = value;
    this.buffers = buffers;
  }
}

function __fxExtractTransfers(buffers) {
  const seen = new Set();
  for (const item of buffers) {
    const buffer = ArrayBuffer.isView(item) ? item.buffer : item;
    if (typeof SharedArrayBuffer === "function" && buffer instanceof SharedArrayBuffer) {
      throw new TypeError("SharedArrayBuffer cannot be transferred; return it directly without ctx.transfer.");
    }
    if (!(buffer instanceof ArrayBuffer)) {
      throw new TypeError("ctx.transfer expects ArrayBuffer or ArrayBufferView values.");
    }
    seen.add(buffer);
  }
  return [...seen];
}

function __fxSerializeCause(cause) {
  if (cause instanceof Error) {
    return { name: cause.name, message: cause.message, stack: cause.stack };
  }
  return cause;
}

function __fxCompile(source) {
  return new Function("return (" + source + ");")();
}

async function __fxHandle(msg, post) {
  if (msg.type === "init") {
    __fxCancelFlag = msg.cancelFlag;
    post({ type: "ready" });
    return;
  }
  if (msg.type === "cancel") {
    const controller = __fxControllers.get(msg.runId);
    if (controller !== undefined) controller.abort();
    return;
  }
  if (msg.type === "shutdown") {
    post({ type: "shutdown_done" });
    return;
  }
  if (msg.type !== "run") return;

  const { runId, taskId, source, input, runtime } = msg;
  let fn = __fxFns.get(taskId);
  if (fn === undefined) {
    if (typeof source !== "string") {
      post({ type: "throw", runId, cause: { name: "Error", message: "Worker function source missing for task." } });
      return;
    }
    try {
      fn = __fxCompile(source);
    } catch (cause) {
      post({ type: "throw", runId, cause: __fxSerializeCause(cause) });
      return;
    }
    __fxFns.set(taskId, fn);
  }

  const controller = new AbortController();
  __fxControllers.set(runId, controller);
  const ctx = {
    runtime,
    signal: controller.signal,
    cancelled: () =>
      __fxCancelFlag !== undefined
        ? Atomics.load(__fxCancelFlag, 0) === 1 || controller.signal.aborted
        : controller.signal.aborted,
    fail: (error) => new __FxWorkerFailure(error),
    transfer: (value, buffers) => new __FxWorkerTransfer(value, buffers ?? [value]),
  };

  try {
    const raw = await fn(input, ctx);
    if (raw instanceof __FxWorkerFailure) {
      try {
        post({ type: "fail", runId, error: raw.error });
      } catch (cause) {
        post({
          type: "clone_error",
          runId,
          message: cause instanceof Error ? cause.message : "Worker failure could not be cloned.",
          cause: __fxSerializeCause(cause),
        });
      }
      return;
    }
    let value = raw;
    let transferList = undefined;
    if (raw instanceof __FxWorkerTransfer) {
      value = raw.value;
      transferList = __fxExtractTransfers(raw.buffers);
    }
    try {
      if (transferList !== undefined && transferList.length > 0) {
        post({ type: "done", runId, value }, transferList);
      } else {
        post({ type: "done", runId, value });
      }
    } catch (cause) {
      post({
        type: "clone_error",
        runId,
        message: cause instanceof Error ? cause.message : "Worker output could not be cloned.",
        cause: __fxSerializeCause(cause),
      });
    }
  } catch (cause) {
    try {
      post({ type: "throw", runId, cause: __fxSerializeCause(cause) });
    } catch {
      post({ type: "throw", runId, cause: { name: "Error", message: String(cause) } });
    }
  } finally {
    __fxControllers.delete(runId);
  }
}
`

export const NODE_INLINE_WORKER_SOURCE = `
import { parentPort, workerData } from "node:worker_threads";
${SHARED_INLINE_BODY}
if (workerData && workerData.cancelFlag) {
  __fxCancelFlag = workerData.cancelFlag;
}
if (parentPort) {
  parentPort.on("message", (msg) => {
    void __fxHandle(msg, (payload, transferList) => {
      if (transferList !== undefined) parentPort.postMessage(payload, transferList);
      else parentPort.postMessage(payload);
    });
  });
  parentPort.postMessage({ type: "ready" });
}
`

export const WEB_INLINE_WORKER_SOURCE = `
${SHARED_INLINE_BODY}
self.addEventListener("message", (event) => {
  void __fxHandle(event.data, (payload, transferList) => {
    if (transferList !== undefined) self.postMessage(payload, transferList);
    else self.postMessage(payload);
  });
});
`
