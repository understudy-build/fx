import { expect, it } from "vitest"

import { Exit } from "../../exit/index.ts"
import { Fx } from "../../fx/index.ts"
import { MemoMap } from "../memo-map.ts"

it("reports re-entry through the current memo ancestry as a cycle", () => {
  const memo = new MemoMap()
  const key = {}
  const cycle = {
    _tag: "Cycle",
    path: [{ identity: Symbol("node"), label: "Recursive" }],
    servicePath: [],
  } as const
  const build = (): Fx.Fx<number> => memo.getOrBuild(key, [key], build, () => cycle) as Fx.Fx<number>

  const exit = Fx.runSync(memo.getOrBuild(key, [], build, () => cycle) as Fx.Fx<number>)

  expect(exit).toEqual(Exit.defect(cycle))
})
