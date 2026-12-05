import { from, toMillis } from "../duration/duration.ts"
import type { Input } from "../duration/duration.ts"

/** Grace period before close interrupts running roots. Throws the `Duration.from` error unchanged. */
export function drainMillis(input: Input = 0): number {
  const drain = from(input)
  if (drain._tag === "Err") throw drain.error
  return toMillis(drain.value)
}
