import { describe, it, expect } from "vitest"

import { pipe } from "../../functions/pipe.ts"
import { Option } from "../../option/index.ts"
import { Result } from "../../result/index.ts"
import type { Result as ResultType } from "../../result/result.types.ts"

describe("dual function pattern", () => {
  describe("Result module", () => {
    describe("map", () => {
      it("works in data-first style", () => {
        const result = Result.map(Result.ok(5), (n) => n * 2)
        expect(result).toMatchObject({ _tag: "Ok", value: 10 })
      })

      it("works in data-last style (pipe)", () => {
        const result = pipe(
          Result.ok(5),
          Result.map((n) => n * 2),
        )
        expect(result).toMatchObject({ _tag: "Ok", value: 10 })
      })
    })

    describe("flatMap", () => {
      it("works in data-first style", () => {
        const result = Result.flatMap(Result.ok(5), (n) => Result.ok(n * 2))
        expect(result).toMatchObject({ _tag: "Ok", value: 10 })
      })

      it("works in data-last style (pipe)", () => {
        const result = pipe(
          Result.ok(5),
          Result.flatMap((n) => Result.ok(n * 2)),
        )
        expect(result).toMatchObject({ _tag: "Ok", value: 10 })
      })
    })

    describe("mapErr", () => {
      it("works in data-first style", () => {
        const result = Result.mapErr(Result.err("error") as ResultType<number, string>, (e) => e.toUpperCase())
        expect(result).toMatchObject({ _tag: "Err", error: "ERROR" })
      })

      it("works in data-last style (pipe)", () => {
        const result = pipe(
          Result.err("error") as ResultType<number, string>,
          Result.mapErr((e) => e.toUpperCase()),
        )
        expect(result).toMatchObject({ _tag: "Err", error: "ERROR" })
      })
    })

    describe("tap", () => {
      it("works in data-first style", () => {
        let sideEffect = 0
        const result = Result.tap(Result.ok(5), (n) => {
          sideEffect = n
        })
        expect(result).toMatchObject({ _tag: "Ok", value: 5 })
        expect(sideEffect).toBe(5)
      })

      it("works in data-last style (pipe)", () => {
        let sideEffect = 0
        const result = pipe(
          Result.ok(5),
          Result.tap((n) => {
            sideEffect = n
          }),
        )
        expect(result).toMatchObject({ _tag: "Ok", value: 5 })
        expect(sideEffect).toBe(5)
      })
    })

    describe("orElse", () => {
      it("works in data-first style", () => {
        const result = Result.orElse(Result.err("error") as ResultType<number, string>, () => Result.ok(42))
        expect(result).toMatchObject({ _tag: "Ok", value: 42 })
      })

      it("works in data-last style (pipe)", () => {
        const result = pipe(
          Result.err("error") as ResultType<number, string>,
          Result.orElse(() => Result.ok(42)),
        )
        expect(result).toMatchObject({ _tag: "Ok", value: 42 })
      })
    })

    describe("filter", () => {
      it("works in data-first style", () => {
        const result = Result.filter(
          Result.ok(5),
          (n) => n > 3,
          (n) => `${n} is too small`,
        )
        expect(result).toMatchObject({ _tag: "Ok", value: 5 })
      })

      it("works in data-last style (pipe)", () => {
        const result = pipe(
          Result.ok(5),
          Result.filter(
            (n) => n > 3,
            (n) => `${n} is too small`,
          ),
        )
        expect(result).toMatchObject({ _tag: "Ok", value: 5 })
      })
    })

    describe("unwrapOr", () => {
      it("works in data-first style", () => {
        const result = Result.unwrapOr(Result.ok(5), 0)
        expect(result).toBe(5)
      })

      it("works in data-last style (pipe)", () => {
        const result = pipe(Result.ok(5), Result.unwrapOr(0))
        expect(result).toBe(5)
      })
    })

    describe("unwrapOrElse", () => {
      it("works in data-first style", () => {
        const result = Result.unwrapOrElse(Result.err("error") as ResultType<number, string>, (e) => e.length)
        expect(result).toBe(5)
      })

      it("works in data-last style (pipe)", () => {
        const result = pipe(
          Result.err("error") as ResultType<number, string>,
          Result.unwrapOrElse((e) => e.length),
        )
        expect(result).toBe(5)
      })
    })

    describe("match", () => {
      it("works in data-first style", () => {
        const result = Result.match(Result.ok(5), {
          Ok: (n) => `Got ${n}`,
          Err: () => "Error",
        })
        expect(result).toBe("Got 5")
      })

      it("works in data-last style (pipe)", () => {
        const result = pipe(
          Result.ok(5),
          Result.match({
            Ok: (n) => `Got ${n}`,
            Err: () => "Error",
          }),
        )
        expect(result).toBe("Got 5")
      })
    })
  })

  describe("Option module", () => {
    describe("map", () => {
      it("works in data-first style", () => {
        const result = Option.map(Option.some(5), (n) => n * 2)
        expect(result).toMatchObject({ _tag: "Some", value: 10 })
      })

      it("works in data-last style (pipe)", () => {
        const result = pipe(
          Option.some(5),
          Option.map((n) => n * 2),
        )
        expect(result).toMatchObject({ _tag: "Some", value: 10 })
      })
    })

    describe("flatMap", () => {
      it("works in data-first style", () => {
        const result = Option.flatMap(Option.some(5), (n) => Option.some(n * 2))
        expect(result).toMatchObject({ _tag: "Some", value: 10 })
      })

      it("works in data-last style (pipe)", () => {
        const result = pipe(
          Option.some(5),
          Option.flatMap((n) => Option.some(n * 2)),
        )
        expect(result).toMatchObject({ _tag: "Some", value: 10 })
      })
    })

    describe("tap", () => {
      it("works in data-first style", () => {
        let sideEffect = 0
        const result = Option.tap(Option.some(5), (n) => {
          sideEffect = n
        })
        expect(result).toMatchObject({ _tag: "Some", value: 5 })
        expect(sideEffect).toBe(5)
      })

      it("works in data-last style (pipe)", () => {
        let sideEffect = 0
        const result = pipe(
          Option.some(5),
          Option.tap((n) => {
            sideEffect = n
          }),
        )
        expect(result).toMatchObject({ _tag: "Some", value: 5 })
        expect(sideEffect).toBe(5)
      })
    })

    describe("orElse", () => {
      it("works in data-first style", () => {
        const result = Option.orElse(Option.none<number>(), () => Option.some(42))
        expect(result).toMatchObject({ _tag: "Some", value: 42 })
      })

      it("works in data-last style (pipe)", () => {
        const result = pipe(
          Option.none<number>(),
          Option.orElse(() => Option.some(42)),
        )
        expect(result).toMatchObject({ _tag: "Some", value: 42 })
      })
    })

    describe("filter", () => {
      it("works in data-first style", () => {
        const result = Option.filter(Option.some(5), (n) => n > 3)
        expect(result).toMatchObject({ _tag: "Some", value: 5 })
      })

      it("works in data-last style (pipe)", () => {
        const result = pipe(
          Option.some(5),
          Option.filter((n) => n > 3),
        )
        expect(result).toMatchObject({ _tag: "Some", value: 5 })
      })
    })

    describe("unwrapOr", () => {
      it("works in data-first style", () => {
        const result = Option.unwrapOr(Option.some(5), 0)
        expect(result).toBe(5)
      })

      it("works in data-last style (pipe)", () => {
        const result = pipe(Option.some(5), Option.unwrapOr(0))
        expect(result).toBe(5)
      })
    })

    describe("unwrapOrElse", () => {
      it("works in data-first style", () => {
        const result = Option.unwrapOrElse(Option.none<number>(), () => 42)
        expect(result).toBe(42)
      })

      it("works in data-last style (pipe)", () => {
        const result = pipe(
          Option.none<number>(),
          Option.unwrapOrElse(() => 42),
        )
        expect(result).toBe(42)
      })
    })

    describe("match", () => {
      it("works in data-first style", () => {
        const result = Option.match(Option.some(5), {
          Some: (n) => `Got ${n}`,
          None: () => "Nothing",
        })
        expect(result).toBe("Got 5")
      })

      it("works in data-last style (pipe)", () => {
        const result = pipe(
          Option.some(5),
          Option.match({
            Some: (n) => `Got ${n}`,
            None: () => "Nothing",
          }),
        )
        expect(result).toBe("Got 5")
      })
    })
  })
})
