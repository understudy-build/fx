/**
 * Dual function utility for creating functions that support both
 * data-first and data-last (curried) calling styles.
 *
 * This pattern is inspired by Effect's dual function implementation.
 * It enables better ergonomics by allowing direct function calls
 * without requiring pipe() for simple operations.
 *
 * @example
 * ```ts
 * // Define a dual function
 * const map = dual<
 *   <T, U>(self: Option<T>, fn: (value: T) => U) => Option<U>,
 *   <T, U>(fn: (value: T) => U) => (self: Option<T>) => Option<U>
 * >(2, (self, fn) => self.some ? some(fn(self.value)) : none())
 *
 * // Use data-first (direct call)
 * map(some(5), x => x * 2) // Option<10>
 *
 * // Use data-last (curried for pipe)
 * pipe(some(5), map(x => x * 2)) // Option<10>
 * ```
 */

/**
 * Creates a function that can be called with all arguments (data-first)
 * or partially applied (data-last) for use in pipe chains.
 *
 * @param arity - The number of arguments in the data-first version (including self)
 * @param body - The implementation function that receives all arguments
 * @returns A function that supports both calling styles
 *
 * @remarks
 * The arity parameter is used to determine whether the function is being
 * called in data-first mode (all arguments provided) or data-last mode
 * (partial application for piping).
 *
 * TypeScript 5.4+ NoInfer is used where appropriate in consuming code
 * to prevent inference from fallback positions.
 */
/* oxlint-disable no-explicit-any, ban-types, no-unsafe-function-type, no-unsafe-assignment, no-unsafe-return, no-unsafe-call, no-unsafe-type-assertion -- Required for highly polymorphic dual implementation that relies on runtime arity dispatch */
export const dual: {
  <DataFirst extends (...args: any) => any, DataLast extends (...args: any) => any>(
    arity: Parameters<DataFirst>["length"],
    body: DataFirst,
  ): DataFirst & DataLast
  <DataFirst extends (...args: any) => any, DataLast extends (...args: any) => any>(
    isDataFirst: (args: IArguments) => boolean,
    body: DataFirst,
  ): DataFirst & DataLast
} = function (arityOrIsDataFirst: number | ((args: IArguments) => boolean), body: Function) {
  if (typeof arityOrIsDataFirst === "function") {
    return function (this: unknown) {
      // oxlint-disable-next-line prefer-rest-params
      if (arityOrIsDataFirst(arguments)) {
        // oxlint-disable-next-line prefer-rest-params
        return body.apply(this, arguments)
      }
      // oxlint-disable-next-line prefer-rest-params
      return ((self: unknown) => body(self, ...arguments)) as unknown
    }
  }
  switch (arityOrIsDataFirst) {
    case 0:
      return body
    case 1:
      return function (this: unknown, a: unknown) {
        if (arguments.length > 0) {
          return body.call(this, a)
        }
        return body.bind(this)
      }
    case 2:
      return function (this: unknown, a: unknown, b: unknown) {
        if (arguments.length >= 2) {
          return body.call(this, a, b)
        }
        return (self: unknown) => body(self, a)
      }
    case 3:
      return function (this: unknown, a: unknown, b: unknown, c: unknown) {
        if (arguments.length >= 3) {
          return body.call(this, a, b, c)
        }
        return (self: unknown) => body(self, a, b)
      }
    case 4:
      return function (this: unknown, a: unknown, b: unknown, c: unknown, d: unknown) {
        if (arguments.length >= 4) {
          return body.call(this, a, b, c, d)
        }
        return (self: unknown) => body(self, a, b, c)
      }
    case 5:
      return function (this: unknown, a: unknown, b: unknown, c: unknown, d: unknown, e: unknown) {
        if (arguments.length >= 5) {
          return body.call(this, a, b, c, d, e)
        }
        return (self: unknown) => body(self, a, b, c, d)
      }
    default:
      return function (this: unknown) {
        // oxlint-disable-next-line prefer-rest-params
        if (arguments.length >= arityOrIsDataFirst) {
          // oxlint-disable-next-line prefer-rest-params
          return body.apply(this, arguments)
        }
        const args = arguments
        return (self: unknown) => body(self, ...args)
      }
  }
} as any
/* oxlint-enable no-explicit-any, ban-types, no-unsafe-function-type, no-unsafe-assignment, no-unsafe-return, no-unsafe-call, no-unsafe-type-assertion */
