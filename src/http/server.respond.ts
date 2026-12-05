import type { Exit } from "../exit/exit.ts"
import { makeFx } from "../fx/fx.make.ts"
import { captureExit, replayExit } from "../fx/fx.runtime.ts"
import type { Fx } from "../fx/fx.types.ts"
import { response } from "./server.failures.ts"
import type { Answered } from "./server.failures.ts"

type Tagged = { readonly _tag: string }
type TagOf<E> = E extends Tagged ? E["_tag"] : never
type Handler<E, K> = (error: Extract<E, { readonly _tag: K }>) => Response

/** Failures fx raises itself; each carries a default response. */
type Builtin = "InvalidRequest" | "RouteNotFound" | "MethodNotAllowed" | "PayloadTooLarge" | "UnsupportedMediaType"

/** Errors without a literal `_tag`: no handler could be keyed on them. */
type Untagged<E> = E extends { readonly _tag: infer T } ? (string extends T ? E : never) : E
type TaggedOnly<E> = [Untagged<E>] extends [never]
  ? unknown
  : { readonly "Server.respond maps errors with a literal _tag only": never }

/** One handler per error tag. The built-in failures carry a default response and may omit theirs. */
export type Handlers<E> = TaggedOnly<E> & { readonly [K in Exclude<TagOf<E>, Builtin>]: Handler<E, K> } & {
  readonly [K in Extract<TagOf<E>, Builtin>]?: Handler<E, K>
}

function answer(app: Fx<Response, unknown, unknown>, handlers: Readonly<Record<string, (error: unknown) => Response>>) {
  return makeFx<Response, never, unknown>(function* () {
    const exit = yield* captureExit(app)
    // oxlint-disable-next-line no-unsafe-type-assertion -- only Err carries the error channel.
    if (exit._tag !== "Err") return yield* replayExit(exit as Exit<Response, never>)
    const error: unknown = exit.error
    const tag =
      typeof error === "object" && error !== null && "_tag" in error && typeof error._tag === "string"
        ? error._tag
        : undefined
    const handle = tag === undefined || !Object.hasOwn(handlers, tag) ? undefined : handlers[tag]
    if (handle !== undefined) return handle(error)
    if (typeof error === "object" && error !== null && response in error) return (error as Answered)[response]()
    throw new Error("Unmapped HTTP failure", { cause: error })
  })
}

/**
 * Map every error of an app to a `Response`, leaving an app that cannot fail.
 * A handler is required for each tag, except for errors that carry a default
 * response; an entry for one of those replaces its default.
 *
 * @example
 * ```ts
 * pipe(app, Server.respond({ FolderNotFound: () => Server.json({ message: "Folder not found" }, { status: 404 }) }))
 * ```
 */
export function respond<E>(handlers: Handlers<E>): <R>(app: Fx<Response, E, R>) => Fx<Response, never, R>
export function respond<E, R>(app: Fx<Response, E, R>, handlers: Handlers<E>): Fx<Response, never, R>
export function respond(...args: ReadonlyArray<unknown>): unknown {
  /* oxlint-disable no-unsafe-type-assertion -- the overloads above type both call forms. */
  if (args.length === 1) {
    const handlers = args[0] as Readonly<Record<string, (error: unknown) => Response>>
    return (app: Fx<Response, unknown, unknown>) => answer(app, handlers)
  }
  return answer(
    args[0] as Fx<Response, unknown, unknown>,
    args[1] as Readonly<Record<string, (error: unknown) => Response>>,
  )
  /* oxlint-enable no-unsafe-type-assertion */
}
