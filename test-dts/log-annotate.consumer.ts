import { Fx, Log } from "@understudy-build/fx"
import { Log as SubpathLog } from "@understudy-build/fx/log"

export const annotate: (fields: Log.Fields) => Fx.Fx<void> = Log.annotate
export const subpathAnnotate: (fields: Log.Fields) => Fx.Fx<void> = SubpathLog.annotate

const program: Fx.Fx<void> = Fx.gen(function* () {
  yield* Log.annotate({ userId: "user_1" })
  yield* SubpathLog.annotate({ tenantId: "tenant_1" })
  yield* Log.info("authenticated")
})
Fx.runSync(program)

// @ts-expect-error Annotation needs a field record.
Log.annotate("user_1")
