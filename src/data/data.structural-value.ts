import { DataContractError } from "./data.contract-error.ts"
import type { StructuralRecord, StructuralValue } from "./data.types.ts"

type CopyState = {
  readonly active: WeakSet<object>
  readonly owned: WeakMap<object, object>
}

const unsupported = (
  reason: DataContractError["reason"],
  path: ReadonlyArray<PropertyKey>,
  description: string,
): never => {
  throw new DataContractError({ reason, path, description })
}

const describePrototype = (value: object): string => {
  const prototype = Object.getPrototypeOf(value) as { constructor?: { name?: unknown } } | null
  const name = prototype?.constructor?.name
  return typeof name === "string" && name.length > 0
    ? `${name} instances are not supported structural values.`
    : "Objects with this prototype are not supported structural values."
}

export function assertStructuralRecord(value: unknown, operation: string): asserts value is StructuralRecord {
  if (value === null || typeof value !== "object") {
    return unsupported(
      "UnsupportedType",
      [],
      `${operation} requires a plain record input; encountered ${value === null ? "null" : typeof value}.`,
    )
  }
  const prototype = Object.getPrototypeOf(value)
  if (Array.isArray(value) || (prototype !== null && prototype !== Object.prototype)) {
    unsupported("UnsupportedPrototype", [], `${operation} requires a plain record input; ${describePrototype(value)}`)
  }
}

export function assertStructuralArray(value: unknown, operation: string): asserts value is readonly StructuralValue[] {
  if (!Array.isArray(value)) {
    unsupported(
      value === null || typeof value !== "object" ? "UnsupportedType" : "UnsupportedPrototype",
      [],
      typeof value === "object" && value !== null
        ? `${operation} requires an array input; ${describePrototype(value)}`
        : `${operation} requires an array input; encountered ${typeof value}.`,
    )
  }
}

const isArrayIndex = (key: string): boolean => {
  const index = Number(key)
  return Number.isInteger(index) && index >= 0 && index < 4_294_967_295 && String(index) === key
}

const copyProperty = (
  source: object,
  target: object,
  key: string,
  path: ReadonlyArray<PropertyKey>,
  state: CopyState,
  pathSegment: PropertyKey = key,
): void => {
  const descriptor = Object.getOwnPropertyDescriptor(source, key)
  if (descriptor === undefined) {
    return unsupported("UnsupportedProperty", [...path, pathSegment], `Property ${JSON.stringify(key)} is missing.`)
  }
  if (descriptor.enumerable !== true || !("value" in descriptor)) {
    unsupported(
      "UnsupportedProperty",
      [...path, pathSegment],
      `Property ${JSON.stringify(key)} must be an enumerable data property.`,
    )
  }

  Object.defineProperty(target, key, {
    value: copyStructuralValue(descriptor.value, [...path, pathSegment], state),
    enumerable: true,
    writable: true,
    configurable: true,
  })
}

const copyArray = (
  source: readonly unknown[],
  path: ReadonlyArray<PropertyKey>,
  state: CopyState,
  freezeRoot: boolean,
): readonly StructuralValue[] => {
  if (Object.getPrototypeOf(source) !== Array.prototype) {
    return unsupported("UnsupportedPrototype", path, describePrototype(source))
  }

  for (const key of Reflect.ownKeys(source)) {
    if (typeof key === "symbol") {
      return unsupported("UnsupportedProperty", [...path, key], "Symbol-keyed array properties are not supported.")
    }
    if (key !== "length" && !isArrayIndex(key)) {
      return unsupported(
        "UnsupportedProperty",
        [...path, key],
        `Array property ${JSON.stringify(key)} is not an indexed element.`,
      )
    }
  }

  const target: StructuralValue[] = []
  target.length = source.length
  state.owned.set(source, target)
  state.active.add(source)

  for (let index = 0; index < source.length; index++) {
    if (Object.hasOwn(source, index)) {
      copyProperty(source, target, String(index), path, state, index)
    }
  }

  state.active.delete(source)
  return freezeRoot ? Object.freeze(target) : target
}

const copyRecord = (
  source: object,
  path: ReadonlyArray<PropertyKey>,
  state: CopyState,
  freezeRoot: boolean,
): Readonly<Record<string, StructuralValue>> => {
  const prototype = Object.getPrototypeOf(source)
  if (prototype !== null && prototype !== Object.prototype) {
    return unsupported("UnsupportedPrototype", path, describePrototype(source))
  }

  const target = Object.create(prototype) as Record<string, StructuralValue>
  state.owned.set(source, target)
  state.active.add(source)

  for (const key of Reflect.ownKeys(source)) {
    if (typeof key === "symbol") {
      return unsupported("UnsupportedProperty", [...path, key], "Symbol-keyed record properties are not supported.")
    }
    copyProperty(source, target, key, path, state)
  }

  state.active.delete(source)
  return freezeRoot ? Object.freeze(target) : target
}

const copyStructuralValue = (
  value: unknown,
  path: ReadonlyArray<PropertyKey>,
  state: CopyState,
  freezeRoot = true,
): StructuralValue => {
  if (value === null || value === undefined) return value

  switch (typeof value) {
    case "boolean":
    case "string":
    case "number":
    case "bigint":
      return value
    case "function":
    case "symbol":
      return unsupported("UnsupportedType", path, `Values of type ${typeof value} are not supported.`)
    case "object": {
      if (state.active.has(value)) {
        return unsupported("CyclicValue", path, "Cyclic structural values are not supported.")
      }

      const owned = state.owned.get(value)
      if (owned !== undefined) return owned as StructuralValue

      return Array.isArray(value)
        ? copyArray(value, path, state, freezeRoot)
        : copyRecord(value, path, state, freezeRoot)
    }
    default:
      return unsupported("UnsupportedType", path, `Values of type ${typeof value} are not supported.`)
  }
}

/** Copy a trusted structural value into deeply owned, frozen storage. */
export function ownStructuralValue<T extends StructuralValue>(value: T): T
export function ownStructuralValue<T extends StructuralValue>(value: T, freezeRoot: false): T
export function ownStructuralValue<T extends StructuralValue>(value: T, freezeRoot = true): T {
  return copyStructuralValue(
    value,
    [],
    { active: new WeakSet<object>(), owned: new WeakMap<object, object>() },
    freezeRoot,
  ) as T
}
