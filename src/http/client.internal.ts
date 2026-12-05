import { makeFx } from "../fx/fx.make.ts"
import { interruptibleAsync } from "../fx/fx.runtime.ts"
import type { Fx } from "../fx/fx.types.ts"
import { err as resultErr, ok as resultOk } from "../result/result.ts"
import { TransportError } from "./client.errors.ts"

type Sent = { readonly method: string; readonly controller: AbortController }

/** How each response was requested, so body readers can name it and abort it. */
export const sent = new WeakMap<Response, Sent>()

export function described(response: Response): { readonly method: string; readonly url: string } {
  return { method: sent.get(response)?.method ?? "GET", url: response.url }
}

/** Read the body at any status; interruption aborts the request that produced it. */
export function body(response: Response): Fx<string, TransportError> {
  return makeFx<string, TransportError>(function* () {
    const { method, url } = described(response)
    return yield* interruptibleAsync(
      async () => {
        try {
          return resultOk(await response.text())
        } catch (cause) {
          return resultErr(new TransportError({ method, url, cause }))
        }
      },
      () => sent.get(response)?.controller.abort(),
    )
  })
}
