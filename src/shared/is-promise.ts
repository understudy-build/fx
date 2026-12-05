/**
 * Check if a value is a Promise.
 */
export function isPromise(value: unknown): value is PromiseLike<unknown> {
  if (value === null) return false
  if (typeof value !== "object" && typeof value !== "function") return false
  return typeof (value as { then?: unknown }).then === "function"
}
