import { expect, it } from "vitest";
import { factorBounds } from "./factorBounds";

it("keeps negative limits, an upper bound of zero and a fractional step", () => {
  expect(factorBounds("-1.25", "0", "0.25", true)).toEqual({ min: -1.25, max: 0, step: 0.25 });
  expect(factorBounds("0", "0.3", "0.1", false)).toEqual({ min: 0, max: 0.3, step: 0.1 });
  expect(factorBounds("-5", "5", "", false)).toEqual({ min: -5, max: 5 });
});

it.each([["", "1", "1"], ["1", "", "1"], ["1", "0", "1"], ["1", "1", "1"],
  ["0", "1", "0"], ["0", "1", ""], ["0", "1", "-1"], ["0", "1", "NaN"],
  ["0", "1", "2"], ["0", "Infinity", "0.1"]])("rejects invalid discrete bounds %s %s %s", (lo, hi, step) => {
  expect(() => factorBounds(lo, hi, step, true)).toThrow();
});
