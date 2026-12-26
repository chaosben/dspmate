import { describe, expect, it } from "vitest";
import type { NumericConstraint } from "../catalogue/index.ts";
import { formatNumber, lengthUnitOf, parseNumber, type NumberWords } from "./format.ts";

const words: NumberWords = { off: "Aus", number: (value, digits) => value.toLocaleString("de", { minimumFractionDigits: digits, maximumFractionDigits: digits }) };
const gain: NumericConstraint = { kind: "range", min: -40, max: 15, step: 0.1 };
const threshold: NumericConstraint = { kind: "range", min: -20, max: 20, step: 0.5, sentinels: [{ value: 20, meaning: "off" }], reference: "dBu" };
const hz: NumericConstraint = { kind: "range", min: 20, max: 20000, step: 1 };
const ratio: NumericConstraint = { kind: "table", values: [1, 1.5, 10, Number.POSITIVE_INFINITY], sentinels: [{ value: 1, meaning: "off" }] };
const time: NumericConstraint = { kind: "range", min: 0, max: 3000, step: 20 };

describe("formatNumber", () => {
  it.each([
    ["gain", gain, 3, "+3,0 dB"], ["gain", gain, 0, "0,0 dB"], ["comp.threshold", threshold, -3.5, "-3,5 dBu"], ["comp.threshold", threshold, 20, "Aus"],
    ["peq.band.frequency", hz, 250, "250 Hz"], ["peq.band.frequency", hz, 1250, "1,25 kHz"], ["comp.ratio", ratio, Number.POSITIVE_INFINITY, "∞:1"],
    ["comp.ratio", ratio, 1.5, "1,5:1"], ["comp.ratio", ratio, 1, "Aus"], ["comp.release", time, 1200, "1,2 s"], ["comp.release", time, 20, "20 ms"],
  ] as const)("%s", (parameter, constraint, value, text) => expect(formatNumber(parameter, constraint, value, words)).toBe(text));
});

describe("parseNumber", () => {
  it.each([
    ["gain", gain, "-3,14", -3.1], ["gain", gain, "+99 dB", 15], ["comp.threshold", threshold, "aus", 20], ["peq.band.frequency", hz, "1,25k", 1250],
    ["peq.band.frequency", hz, "2 kHz", 2000], ["comp.ratio", ratio, "∞:1", Number.POSITIVE_INFINITY], ["comp.ratio", ratio, "9:1", 10], ["comp.release", time, "1.2s", 1200],
    ["gain", gain, "laut", undefined], ["gain", gain, "3 kHz", undefined], ["gain", gain, "", undefined],
  ] as const)("%s %#", (parameter, constraint, typed, value) => expect(parseNumber(parameter, constraint, typed)).toBe(value));

  it("reads back everything it writes", () => {
    for (const [parameter, constraint, value] of [["gain", gain, -12.3], ["comp.threshold", threshold, 20], ["peq.band.frequency", hz, 12345], ["comp.ratio", ratio, 1.5]] as const) {
      expect(parseNumber(parameter, constraint, formatNumber(parameter, constraint, value, words))).toBe(value);
    }
  });
});

describe("a delay as a distance", () => {
  const delay: NumericConstraint = { kind: "range", min: 0, max: 680, step: 1 / 96 };
  it("is shown in metres or feet at 343 m/s", () => {
    expect(formatNumber("delay.time", delay, 10, words, "m")).toBe("3,43 m");
    expect(formatNumber("delay.time", delay, 10, words, "ft")).toBe("11,25 ft");
    expect(formatNumber("comp.release", time, 20, words, "m")).toBe("20 ms");
  });
  it.each([["3,43 m", undefined], ["3.43", "m"], ["10 ms", "m"], ["10", undefined], ["0.01 s", "ft"], ["11,2533 ft", undefined], ["11.2533'", "m"], ["11.2533", "ft"]] as const)("reads %s", (typed, unit) =>
    expect(parseNumber("delay.time", delay, typed, unit)).toBeCloseTo(10, 6));
  it("lands on the device's grid", () => {
    const value = parseNumber("delay.time", delay, "3,4 m") ?? 0;
    expect(value * 96).toBeCloseTo(Math.round((3.4 / 343) * 1000 * 96), 6);
    expect(parseNumber("gain", gain, "3 m")).toBeUndefined();
  });
  it("takes the unit from the region of the first language", () => {
    expect([["en-US", "de"], ["de"], ["de-DE", "en-US"], ["en-GB"], ["en"], [], ["?"]].map(lengthUnitOf)).toEqual(["ft", "m", "m", "m", "m", "m", "m"]);
  });
});
