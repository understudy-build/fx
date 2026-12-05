export type DataContractErrorReason = "UnsupportedType" | "UnsupportedPrototype" | "UnsupportedProperty" | "CyclicValue"

type DataContractErrorOptions = {
  readonly reason: DataContractErrorReason
  readonly path: ReadonlyArray<PropertyKey>
  readonly description: string
}

const formatPath = (path: ReadonlyArray<PropertyKey>): string => {
  if (path.length === 0) return "$"

  return path.reduce<string>((formatted, segment) => {
    if (typeof segment === "number") return `${formatted}[${segment}]`
    if (typeof segment === "symbol") return `${formatted}[${String(segment)}]`
    return `${formatted}[${JSON.stringify(segment)}]`
  }, "$")
}

/** A synchronous programmer error raised for unsupported structural data. */
export class DataContractError extends Error {
  readonly _tag = "DataContractError"
  readonly reason: DataContractErrorReason
  readonly path: ReadonlyArray<PropertyKey>
  readonly description: string

  constructor(options: DataContractErrorOptions) {
    super(`${options.reason} at ${formatPath(options.path)}: ${options.description}`)
    this.name = "DataContractError"
    this.reason = options.reason
    this.path = Object.freeze([...options.path])
    this.description = options.description
  }
}
