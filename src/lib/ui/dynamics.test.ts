import { describe, expect, it } from "vitest";
import type { Constraint } from "../catalogue/index.ts";
import { dynamicsOf, timeCourse } from "./dynamics.ts";

const threshold: Constraint = { kind: "range", min: -90, max: 20, step: 0.5 };
const ratio: Constraint = { kind: "table", values: [1, 2, 4, 10, Number.POSITIVE_INFINITY], sentinels: [{ value: 1, meaning: "off" }] };
const kneeWidth: Constraint = { kind: "range", min: 0, max: 12, step: 1 };
const at = (type: Parameters<typeof dynamicsOf>[0], fields: Record<string, Constraint>, values: Record<string, number | boolean>, ...inputs: number[]) => {
  const curve = dynamicsOf(type, fields, values);
  return inputs.map((input) => curve?.transfer(input));
};

describe("compressor", () => {
  const fields = { threshold, ratio, kneeWidth };
  it("bends at the threshold and follows the ratio above it", () => {
    expect(at("compressor", fields, { threshold: -20, ratio: 4, kneeWidth: 0 }, -40, -20, 0)).toEqual([-40, -20, -15]);
    expect(at("compressor", fields, { threshold: -20, ratio: Number.POSITIVE_INFINITY, kneeWidth: 0 }, 0)).toEqual([-20]);
  });
  it("meets both straight lines at the ends of the knee", () => {
    const [start, middle, end] = at("compressor", fields, { threshold: -20, ratio: 2, kneeWidth: 12 }, -26, -20, -14);
    expect(start).toBeCloseTo(-26);
    expect(middle).toBeCloseTo(-20.75);
    expect(end).toBeCloseTo(-17);
  });
  it("does nothing at 1:1 or bypassed, but keeps the makeup", () => {
    expect(at("compressor", fields, { threshold: -20, ratio: 1, kneeWidth: 0, makeup: 3 }, 0)).toEqual([3]);
    expect(at("compressor", fields, { threshold: -20, ratio: 4, kneeWidth: 0, bypassed: true }, 0)).toEqual([0]);
  });
  it("turns a dragged ratio point back into the ratio", () => {
    const curve = dynamicsOf("compressor", fields, { threshold: -20, ratio: 4, kneeWidth: 0, makeup: 3 });
    const handle = curve?.handles.find(({ field }) => field === "ratio");
    expect(handle?.at(0, handle.output)).toBe(4);
    expect([40, -7, -40].map((output) => handle?.at(0, output))).toEqual([1, 4, Number.POSITIVE_INFINITY]);
  });
});

it("a limiter holds its threshold, and is off at its end stop", () => {
  const fields: Record<string, Constraint> = { threshold: { kind: "range", min: -90, max: 20, step: 0.5, sentinels: [{ value: 20, meaning: "off" }] } };
  expect(at("limiter", fields, { threshold: -6 }, -10, 10)).toEqual([-10, -6]);
  expect(at("limiter", fields, { threshold: 20 }, 25)).toEqual([25]);
});
it("a gate is silent below its threshold", () => {
  expect(at("noiseGate", { threshold }, { threshold: -50 }, -51, -50)).toEqual([Number.NEGATIVE_INFINITY, -50]);
});
it("an AGC lifts towards Hold and holds at Compression, each no further than its ratio", () => {
  const fields = { expThreshold: threshold, holdThreshold: threshold, cmpThreshold: threshold };
  const values = { expThreshold: -50, holdThreshold: -30, cmpThreshold: 0, expRatio: 2, cmpRatio: 2 };
  const [below, lifted, near, hold, held, beyond] = at("agc", fields, values, -51, -45, -32, -20, 3, 10);
  expect([below, near, hold, held]).toEqual([-51, -30, -20, 0]);
  expect(lifted).toBeCloseTo(-38.98, 2);
  expect(beyond).toBeCloseTo(3.98, 2);
});
it("draws nothing for other blocks", () => {
  expect(dynamicsOf("delay", {}, {})).toBeUndefined();
});

it("attack, hold and release follow one another", () => {
  const course = timeCourse({ attack: 10, hold: 50, release: 100 });
  if (course === undefined) throw new Error("no course");
  expect(course.effect(-1)).toBe(0);
  expect(course.effect(10)).toBeCloseTo(0.632, 3);
  expect(course.effect(course.loud + 50)).toBe(course.effect(course.loud + 1));
  expect(course.effect(course.loud + 150) / course.effect(course.loud)).toBeCloseTo(0.368, 3);
  expect(timeCourse({ expTime: 5 })).toBeUndefined();
});
