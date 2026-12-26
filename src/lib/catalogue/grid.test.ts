import { describe, expect, it } from "vitest";
import { nearest, positionOf, stepped, valueAt, type NumericConstraint } from "./grid.ts";

const gain: NumericConstraint = { kind: "range", min: -40, max: 15, step: 0.1 };
const frequency: NumericConstraint = { kind: "range", min: 20, max: 20000, step: 1 };
const delay: NumericConstraint = { kind: "range", min: 0, max: 680, step: 0.0208 };
const ratio: NumericConstraint = { kind: "table", values: [1, 2, 10, Number.POSITIVE_INFINITY] };

describe("grid", () => {
  it("finds the nearest value and stops at the ends", () => {
    expect(nearest(gain, -3.14)).toBe(-3.1);
    expect(nearest(gain, 99)).toBe(15);
    expect(nearest(ratio, 5)).toBe(2);
    expect(nearest(ratio, 1000)).toBe(10);
    expect(nearest(ratio, Number.POSITIVE_INFINITY)).toBe(Number.POSITIVE_INFINITY);
  });
  it("steps without collecting rounding errors", () => {
    let value = 0;
    for (let n = 0; n < 100; n += 1) value = stepped(gain, value, -1);
    expect(value).toBe(-10);
    expect(stepped(ratio, 10, 1)).toBe(Number.POSITIVE_INFINITY);
    expect(stepped(ratio, Number.POSITIVE_INFINITY, 5)).toBe(Number.POSITIVE_INFINITY);
    expect(stepped(ratio, Number.POSITIVE_INFINITY, -1)).toBe(10);
  });
  it.each([gain, frequency, delay, ratio])("returns to the same value from its position", (constraint) => {
    for (let n = 0; n <= 200; n += 1) {
      const value = valueAt(constraint, n / 200);
      expect(valueAt(constraint, positionOf(constraint, value))).toBe(value);
    }
    expect([positionOf(constraint, -1e9), positionOf(constraint, 1e9)].every((at) => at >= 0 && at <= 1)).toBe(true);
  });
  it("puts the geometric middle of a wide range in the middle", () => {
    expect(valueAt(frequency, 0.5)).toBeCloseTo(632, 0);
  });
});
