import { describe, expect, it, expectTypeOf } from "vitest"

import { pipe } from "../../functions/index.ts"
import { Result } from "../../result/index.ts"
import { Schema } from "../../schema/index.ts"
import { Data } from "../index.ts"

// ============================================================================
// Test Schemas
// ============================================================================

const Circle = Schema.tagged("Circle", { radius: Schema.number() })
const Square = Schema.tagged("Square", { size: Schema.number() })
const Rectangle = Schema.tagged("Rectangle", { width: Schema.number(), height: Schema.number() })

const Shape = Schema.union(Circle, Square, Rectangle)
type Shape = Schema.Type<typeof Shape>

// ============================================================================
// Match Function Tests
// ============================================================================

describe("match", () => {
  // Helper to simulate receiving a shape from elsewhere (preserves union type)
  function getShape(variant: "circle" | "square" | "rectangle"): Shape {
    if (variant === "circle") {
      const r = Circle({ radius: 10 })
      if (!Result.isOk(r)) throw new Error("Failed to create Circle")
      return r.value
    }
    if (variant === "square") {
      const r = Square({ size: 5 })
      if (!Result.isOk(r)) throw new Error("Failed to create Square")
      return r.value
    }
    const r = Rectangle({ width: 10, height: 20 })
    if (!Result.isOk(r)) throw new Error("Failed to create Rectangle")
    return r.value
  }

  it("should match Circle variant", () => {
    const shape: Shape = getShape("circle")

    const result = Data.match(shape, {
      Circle: (c) => `Circle with radius ${c.radius}`,
      Square: (s) => `Square with size ${s.size}`,
      Rectangle: (r) => `Rectangle ${r.width}x${r.height}`,
    })

    expect(result).toBe("Circle with radius 10")
  })

  it("should match Square variant", () => {
    const shape: Shape = getShape("square")

    const result = Data.match(shape, {
      Circle: (c) => `Circle with radius ${c.radius}`,
      Square: (s) => `Square with size ${s.size}`,
      Rectangle: (r) => `Rectangle ${r.width}x${r.height}`,
    })

    expect(result).toBe("Square with size 5")
  })

  it("should match Rectangle variant", () => {
    const shape: Shape = getShape("rectangle")

    const result = Data.match(shape, {
      Circle: (c) => `Circle with radius ${c.radius}`,
      Square: (s) => `Square with size ${s.size}`,
      Rectangle: (r) => `Rectangle ${r.width}x${r.height}`,
    })

    expect(result).toBe("Rectangle 10x20")
  })

  it("should return different types based on handlers", () => {
    const shape: Shape = getShape("circle")

    // Return numbers
    const area = Data.match(shape, {
      Circle: (c) => Math.PI * c.radius ** 2,
      Square: (s) => s.size ** 2,
      Rectangle: (r) => r.width * r.height,
    })

    expect(area).toBeCloseTo(Math.PI * 100)
    expectTypeOf(area).toEqualTypeOf<number>()
  })

  it("returns the union of the handlers' return types", () => {
    const shape: Shape = getShape("square")

    const described = Data.match(shape, {
      Circle: (c) => c.radius,
      Square: () => "square",
      Rectangle: () => null,
    })

    expect(described).toBe("square")
    expectTypeOf(described).toEqualTypeOf<number | string | null>()
  })

  it("rejects missing and unknown handlers at compile time", () => {
    const shape: Shape = getShape("circle")

    // @ts-expect-error Rectangle has no handler.
    Data.match(shape, { Circle: () => 1, Square: () => 2 })
    // @ts-expect-error Triangle is not a variant.
    Data.match(shape, { Circle: () => 1, Square: () => 2, Rectangle: () => 3, Triangle: () => 4 })

    expectTypeOf({ Circle: () => 1, Square: () => 2 }).not.toExtend<Data.MatchHandlers<Shape>>()
  })

  it("infers the result in the handlers-first form", () => {
    const shape: Shape = getShape("rectangle")

    const area = pipe(
      shape,
      Data.match({
        Circle: (c: Extract<Shape, { _tag: "Circle" }>) => c.radius,
        Square: () => 2,
        Rectangle: () => "wide",
      }),
    )

    expect(area).toBe("wide")
    expectTypeOf(area).toEqualTypeOf<number | string>()
  })

  it("matches a lone tagged value", () => {
    const Only = Schema.tagged("Only", { value: Schema.string() })
    const only = Only({ value: "test" })
    if (!Result.isOk(only)) throw new Error("Failed to create Only")

    expect(Data.match(only.value, { Only: (o) => o.value.toUpperCase() })).toBe("TEST")
  })
})

// ============================================================================
// matchPartial
// ============================================================================

/* oxlint-disable typescript/prefer-readonly-parameter-types -- tagged errors are Error instances, which are never readonly */

class NotFoundError extends Data.TaggedError("NotFoundError")<{ readonly id: string }> {}
class ValidationError extends Data.TaggedError("ValidationError")<{ readonly field: string }> {}
type Profile = { readonly name: string }
type ProfileError = NotFoundError | ValidationError | Result.ThrownError

const recoverMissing = (loaded: Result.Result<Profile, ProfileError>): Result.Result<Profile, unknown> =>
  Result.orElse(loaded, (error) =>
    Data.matchPartial(error, { NotFoundError: ({ id }) => Result.ok({ name: `guest-${id}` }) }),
  )

describe("matchPartial", () => {
  it("returns the handler's result for a handled variant", () => {
    const recovered = recoverMissing(Result.err(new NotFoundError({ id: "u1" })))

    expect(recovered).toMatchObject({ _tag: "Ok", value: { name: "guest-u1" } })
  })

  it("wraps an unhandled variant in Result.err by default", () => {
    const invalid = new ValidationError({ field: "email" })

    const recovered = recoverMissing(Result.err(invalid))

    expect(Result.match(recovered, { Ok: () => undefined, Err: (error) => error })).toBe(invalid)
  })

  it("passes an unhandled variant to onUnhandled", () => {
    type State = { readonly _tag: "Loading" } | { readonly _tag: "Loaded"; readonly name: string }
    const loaded = { _tag: "Loaded", name: "Ada" } as State

    const view = Data.matchPartial(loaded, { Loading: () => "spinner" }, (rest) => rest)

    expect(view).toBe(loaded)
  })

  it("ignores handler-object prototype keys", () => {
    type Builtin = { readonly _tag: "toString" } | { readonly _tag: "Custom" }
    const builtin = { _tag: "toString" } as Builtin

    const matched = Data.matchPartial(builtin, { Custom: () => "custom" }, () => "unhandled")

    expect(matched).toBe("unhandled")
  })
})

/* oxlint-enable typescript/prefer-readonly-parameter-types */
