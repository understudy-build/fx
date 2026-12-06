import { WorkerError } from "./worker.errors.ts"
import type { Transfer, Transferable } from "./worker.types.ts"

/* oxlint-disable no-unsafe-type-assertion -- Transferred wraps arbitrary payloads across the thread boundary. */

export class Transferred<T = unknown> {
  readonly value: T
  readonly buffers: ReadonlyArray<Transferable>

  constructor(value: T, buffers: ReadonlyArray<Transferable>) {
    this.value = value
    this.buffers = buffers
  }
}

/**
 * Mark a buffer (or an object together with its transferable buffers) so the
 * receiving thread takes its memory without copying.
 *
 * A transferred buffer is detached in the sender (`byteLength === 0`), so avoid
 * retrying an effect built with a transferred buffer. Transferring a subarray
 * view detaches its entire underlying `ArrayBuffer`.
 */
export function transfer<T extends Transferable>(value: T): Transfer<T>
export function transfer<T extends object>(value: T, buffers: ReadonlyArray<Transferable>): Transfer<T>
export function transfer(value: unknown, buffers?: ReadonlyArray<Transferable>): Transfer<unknown> {
  const list = buffers ?? [value as Transferable]
  return new Transferred(value, list) as unknown as Transfer<unknown>
}

const isSharedArrayBuffer = (value: unknown): boolean =>
  typeof SharedArrayBuffer === "function" && value instanceof SharedArrayBuffer

/** Extract deduplicated `ArrayBuffer` references for `postMessage`, rejecting `SharedArrayBuffer`. */
function extractTransferList(buffers: ReadonlyArray<Transferable>): Array<ArrayBuffer> {
  const seen = new Set<ArrayBuffer>()
  for (const item of buffers) {
    const buffer: unknown = ArrayBuffer.isView(item) ? item.buffer : item
    if (isSharedArrayBuffer(buffer)) {
      throw new WorkerError({
        reason: "clone",
        message: "SharedArrayBuffer cannot be transferred; pass it directly without Worker.transfer.",
      })
    }
    if (!(buffer instanceof ArrayBuffer)) {
      throw new WorkerError({
        reason: "clone",
        message: "Worker.transfer expects ArrayBuffer or ArrayBufferView values.",
        cause: item,
      })
    }
    seen.add(buffer)
  }
  return [...seen]
}

export function unwrapTransfer(input: unknown): {
  readonly value: unknown
  readonly transferList: Array<ArrayBuffer>
} {
  if (input instanceof Transferred) {
    return { value: input.value, transferList: extractTransferList(input.buffers) }
  }
  return { value: input, transferList: [] }
}

/**
 * Clone a value via `structuredClone`, detaching any transferred buffers just
 * like `postMessage` does across real threads.
 */
export function cloneWithTransfer(value: unknown, transferList: ReadonlyArray<ArrayBuffer>): unknown {
  try {
    return transferList.length > 0 ? structuredClone(value, { transfer: [...transferList] }) : structuredClone(value)
  } catch (cause) {
    throw new WorkerError({
      reason: "clone",
      message: cause instanceof Error ? cause.message : "Value could not be cloned across the worker boundary.",
      cause,
    })
  }
}

/* oxlint-enable no-unsafe-type-assertion */
