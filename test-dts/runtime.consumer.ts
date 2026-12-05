import { Fx, Layer, Runtime, Service } from "@understudy-build/fx"

const Port = Service.tag<number>()("Port")
const Secret = Service.tag<string>()("Secret")

export async function application() {
  const opened = await Runtime.open(Layer.ok(Port, 3000))
  if (opened._tag !== "Ok") return opened
  const runtime = opened.value
  await runtime.runPromise(
    Fx.gen(function* () {
      return yield* Port
    }),
  )
  const secretRequired = Fx.gen(function* () {
    return yield* Secret
  })
  // @ts-expect-error The runtime's fixed graph does not provide Secret.
  runtime.runFork(secretRequired)
  const incomplete = Layer.fx(
    Port,
    Fx.gen(function* () {
      yield* Secret
      return 3000
    }),
  )
  // @ts-expect-error Startup requires a closed graph.
  void Runtime.open(incomplete)
  await runtime.close()
  return runtime
}
