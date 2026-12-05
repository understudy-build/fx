import { deepEquals, deepHash } from "../equality/equality.ts"
import { DataContractError } from "./data.contract-error.ts"
import { assertStructuralRecord, ownStructuralValue } from "./data.structural-value.ts"
import type { StructuralRecord, StructValue } from "./data.types.ts"

/**
 * Create a frozen struct value with structural equality.
 *
 * Unlike tagged(), struct() does not add a _tag discriminator.
 * Use this for simple value objects that don't need discrimination.
 *
 * The returned object is frozen (immutable) and has non-enumerable
 * equals() and hash() methods for structural comparison.
 */
export function struct<T extends StructuralRecord>(input: T): StructValue<T> {
  assertStructuralRecord(input, "Data.struct()")

  for (const key of ["equals", "hash"] as const) {
    if (Object.hasOwn(input, key)) {
      throw new DataContractError({
        reason: "UnsupportedProperty",
        path: [key],
        description: `Data.struct() reserves the ${JSON.stringify(key)} property.`,
      })
    }
  }

  const value = ownStructuralValue(input, false)

  Object.defineProperty(value, "equals", {
    value: (other: T) => deepEquals(value, other),
    enumerable: false,
    writable: false,
    configurable: false,
  })

  Object.defineProperty(value, "hash", {
    value: () => deepHash(value),
    enumerable: false,
    writable: false,
    configurable: false,
  })

  // oxlint-disable-next-line no-unsafe-type-assertion -- Required for generic struct return type
  return Object.freeze(value) as StructValue<T>
}
