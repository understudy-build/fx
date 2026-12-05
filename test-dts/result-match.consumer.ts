import { Result } from "@understudy-build/fx"

// oxlint-disable-next-line require-await -- verifies that an async boundary flattens the mixed handler return types
export async function readValue(result: Result.Result<number, string>): Promise<number | undefined> {
  return Result.match(result, {
    Ok: (value) => value,
    Err: async () => {
      await Promise.resolve()
      return undefined
    },
  })
}

const recoverValue = Result.match({
  Ok: (value: number) => value,
  Err: async (_error: string) => {
    await Promise.resolve()
    return undefined
  },
})

// oxlint-disable-next-line require-await -- verifies that an async boundary flattens the curried matcher return type
export async function readValueCurried(result: Result.Result<number, string>): Promise<number | undefined> {
  return recoverValue(result)
}
