import { describe, expect, it } from "vitest";
import { profile as i2600 } from "../profiles/phonic-i2600.ts";
import { profile as dsp206 } from "../profiles/tracks-dsp206.ts";
import { signalPaths } from "./signal-path.ts";

const output = { side: "output", index: 0 } as const;

describe("signal paths", () => {
  it("lets an input hear itself", () => {
    expect(signalPaths(dsp206, {}, { side: "input", index: 1 })).toEqual([{ input: 1, db: 0 }]);
  });
  it("weighs each input with its level in the matrix", () => {
    expect(signalPaths(dsp206, { "matrix.0": { sources: [1, 0], levels: [0, -6] } }, output)).toEqual([{ input: 0, db: 0 }, { input: 1, db: -6 }]);
    expect(signalPaths(dsp206, { "matrix.0": { sources: [], levels: [0, 0] } }, output)).toEqual([]);
  });
  it("takes a sum of inputs apart", () => {
    const sum = i2600.topology.routing.sources.findIndex(({ kind }) => kind === "sum");
    expect(signalPaths(i2600, { "matrix.0": { sources: [sum] } }, output)).toEqual([{ input: 0, db: 0 }, { input: 1, db: 0 }]);
  });
});
