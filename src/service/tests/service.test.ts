import { describe, expect, expectTypeOf, it } from "vitest"

import { Service } from "../index.ts"

type Config = { readonly dbUrl: string }

describe("Service", () => {
  it("names the requirement by its key", () => {
    const Config = Service.tag<Config>()("Config")

    expect(Config.key).toBe("Config")
    expectTypeOf<Service.Key<typeof Config>>().toEqualTypeOf<"Config">()
    expectTypeOf<Service.Value<typeof Config>>().toEqualTypeOf<Config>()
  })

  it("allows the same key to be defined again", () => {
    expect(() => [Service.tag<Config>()("Reloaded"), Service.tag<Config>()("Reloaded")]).not.toThrow()
  })

  it("rejects keys that are not one string literal", () => {
    const widened: string = "Config"
    const pattern = "db" as `${string}/db`
    const union = "a" as "a" | "b"
    const literal = Service.tag<Config>()("Config")

    expectTypeOf<Service.Key<typeof literal>>().toEqualTypeOf<"Config">()
    // @ts-expect-error A widened key would satisfy every requirement.
    Service.tag<Config>()(widened)
    // @ts-expect-error A template pattern is not one key.
    Service.tag<Config>()(pattern)
    // @ts-expect-error A union is not one key.
    Service.tag<Config>()(union)
  })
})
