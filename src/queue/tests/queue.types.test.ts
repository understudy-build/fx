import { expectTypeOf, it } from "vitest"

import { Queue } from "../index.ts"

it("infers enqueue return types from task results", () => {
  const queue = Queue.make()

  expectTypeOf(queue.enqueue(() => 42)).toEqualTypeOf<Promise<number>>()
  expectTypeOf(queue.enqueue(async () => "ok")).toEqualTypeOf<Promise<string>>()
})

it("exports the queue's types under the namespace", () => {
  const queue: Queue.Queue = Queue.make({ capacity: 10, concurrency: "unbounded", paused: true })
  const task: Queue.Task<Response> = (signal) => fetch("/", { signal })
  const options: Queue.Options = { concurrency: 2 satisfies Queue.Concurrency }

  expectTypeOf(queue.enqueue(task)).toEqualTypeOf<Promise<Response>>()
  expectTypeOf(Queue.make(options).running).toBeNumber()
  expectTypeOf(queue.waiting).toBeNumber()
})

it("narrows the state by tag", () => {
  const state: Queue.State = Queue.make().state

  expectTypeOf(state._tag === "Aborting" ? state.reason : undefined).toBeUnknown()
  // @ts-expect-error only an aborting queue carries a reason
  void (state._tag === "Closing" && state.reason)
})
