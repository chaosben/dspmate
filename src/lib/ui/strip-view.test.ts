import { describe, expect, it } from "vitest";
import { i2600Driver } from "../protocol/phonic-i2600/index.ts";
import { profile as i2600Profile } from "../profiles/phonic-i2600.ts";
import { profile as dsp206Profile } from "../profiles/tracks-dsp206.ts";
import { acts, blockOf, repairValue } from "./strip-view.ts";

describe("repairValue", () => {
  it("offers quiet for a fader, else zero or the nearest to it", () => {
    expect(repairValue("gain", { kind: "range", min: -40, max: 15, step: 0.1 })).toBe(-40);
    expect(repairValue("comp.makeup", { kind: "range", min: 0, max: 15, step: 0.5 })).toBe(0);
    expect(repairValue("limiter.threshold", { kind: "range", min: -14, max: 16, step: 0.2 })).toBe(0);
    expect(repairValue("peq.band.frequency", { kind: "range", min: 20, max: 20000, step: 1 })).toBe(20);
  });
});

describe("a value the unit should not hold", () => {
  it("is not shown as a number and can be written over (output 4's makeup at ff, 2026-12-26_16)", () => {
    const blank = i2600Driver.blank();
    const broken = { ...blank, outputs: blank.outputs.map((output, k) => (k === 3 ? { ...output, makeup: 0xff } : output)) };
    expect(i2600Driver.view(broken)["out.3.compressor"]).not.toHaveProperty("makeup");
    const repaired = i2600Driver.edit(broken, { path: "out.3.compressor", values: { makeup: 0 } });
    expect(repaired.ok && i2600Driver.plan(broken, repaired.value)).toMatchObject({ ok: true, value: { requests: [{ kind: "makeup", channel: 5, raw: 0 }] } });
  });
});

describe("the feedback eliminator in the chain", () => {
  it("acts while it runs, and while notches are placed", () => {
    const slot = i2600Profile.topology.inputs[0]?.chain.find((entry) => blockOf(entry).id === "insert");
    if (slot === undefined) throw new Error("no insert");
    const with_ = (active: boolean, inserted: boolean) =>
      acts(slot, { "in.0.insert": { mode: "feedback-eliminator" }, "in.0.feedback": { active }, "in.0.feedback.3": { frequency: 2499, inserted } }, "in.0");
    expect([with_(false, false), with_(true, false), with_(false, true)]).toEqual([false, true, true]);
  });
});

describe("what is out of the way without a switch", () => {
  const actsIn = (profile: typeof i2600Profile, id: string, values: Record<string, number | boolean>): boolean => {
    const slot = profile.topology.inputs[0]?.chain.find((entry) => blockOf(entry).id === id);
    if (slot === undefined) throw new Error(`no ${id}`);
    return acts(slot, { [`in.0.${id}`]: values }, "in.0");
  };
  it("is a delay of 0", () => {
    for (const profile of [i2600Profile, dsp206Profile]) expect([0, 0.5].map((time) => actsIn(profile, "delay", { time }))).toEqual([false, true]);
  });
  it("is a gate at its lowest threshold; one with a switch goes by that", () => {
    expect([-90, -89.5].map((threshold) => actsIn(dsp206Profile, "gate", { threshold }))).toEqual([false, true]);
    expect([true, false].map((bypassed) => actsIn(i2600Profile, "gate", { bypassed, threshold: -80 }))).toEqual([false, true]);
  });
});
