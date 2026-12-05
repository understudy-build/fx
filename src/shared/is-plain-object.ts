/**
 * Check if a value is a plain object.
 * A plain object is an object created with `{}`, `Object.create(null)`, or `new Object()`.
 * Arrays, functions, dates, maps, etc. are not considered plain objects.
 */
export function isPlainObject(value: unknown): value is Record<PropertyKey, unknown> {
  if (value === null || typeof value !== "object") {
    return false
  }

  return Object.getPrototypeOf(value) === null || Object.getPrototypeOf(value) === Object.prototype
}
