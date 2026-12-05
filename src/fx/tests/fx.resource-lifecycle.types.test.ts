import { expectTypeOf, it } from "vitest"

import type { Exit } from "../../exit/index.ts"
import { pipe } from "../../functions/pipe.ts"
import { Scope } from "../../scope/index.ts"
import { Service } from "../../service/index.ts"
import { Fx } from "../index.ts"

type FinalizerService = { readonly finalizer: true }

type ProtectedRequirement = "Protected"
type FinalizerRequirement = "Finalizer"
type AcquireRequirement = "Acquire"
type UseRequirement = "Use"
type ReleaseRequirement = "Release"

declare const effect: Fx.Fx<number, "effect-error", ProtectedRequirement>
declare const finalizer: Fx.Fx<void, never, FinalizerRequirement>
declare const acquire: Fx.Fx<{ readonly id: number }, "acquire-error", AcquireRequirement>
declare const use: (resource: { readonly id: number }) => Fx.Fx<string, "use-error", UseRequirement>
declare const release: (
  resource: { readonly id: number },
  exit: Exit.Exit<string, "use-error">,
) => Fx.Fx<void, never, ReleaseRequirement>

it("preserves lifecycle success, error, and requirement channels", () => {
  const _assertLifecycleTypes = () => {
    expectTypeOf(Fx.ensuring(effect, () => finalizer)).toEqualTypeOf<
      Fx.Fx<number, "effect-error", ProtectedRequirement | FinalizerRequirement>
    >()
    const piped = pipe(
      effect,
      Fx.ensuring((_exit: Exit.Exit<number, "effect-error">) => finalizer),
    )
    const _pipedContract: Fx.Fx<number, "effect-error", ProtectedRequirement | FinalizerRequirement> = piped
    void _pipedContract

    expectTypeOf(Fx.acquireUseRelease(acquire, { use, release })).toEqualTypeOf<
      Fx.Fx<string, "acquire-error" | "use-error", AcquireRequirement | UseRequirement | ReleaseRequirement>
    >()

    const scoped = Fx.acquireRelease(acquire, () => finalizer)
    expectTypeOf(scoped).toEqualTypeOf<
      Fx.Fx<{ readonly id: number }, "acquire-error", AcquireRequirement | FinalizerRequirement | Scope.Key>
    >()
  }
  void _assertLifecycleTypes
})

it("keeps scope requirements on registration and removes them from close", () => {
  const FinalizerToken = Service.tag<FinalizerService>()("LifecycleFinalizerToken")
  const scope = Scope.make()
  const registration = scope.addFinalizer(() =>
    Fx.gen(function* () {
      yield* FinalizerToken
    }),
  )

  expectTypeOf(registration).toEqualTypeOf<Fx.Fx<void, never, "LifecycleFinalizerToken">>()
  expectTypeOf(scope.close()).toEqualTypeOf<Fx.Fx<void>>()
})
