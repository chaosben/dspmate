import { describe, expect, it } from "vitest";
import type { CanonicalState } from "../catalogue/index.ts";
import { profile as i2600 } from "../profiles/phonic-i2600.ts";
import { profile as dsp206 } from "../profiles/tracks-dsp206.ts";
import type { DeviceProfile } from "../profiles/types.ts";
import { demoDevice } from "./demo.ts";
import { openSession } from "./device-session.ts";
import { describe as describeUnit } from "./settings-file.ts";
import { sameChannels, transfer, type TransferOptions } from "./transfer.ts";

const open = async (profile: DeviceProfile) => {
  const driver = await profile.driver?.();
  if (driver === undefined) throw new Error("no driver");
  const result = await openSession({ profile, ...demoDevice(profile, driver) });
  if (result.kind !== "open") throw new Error(result.reason);
  return result.session;
};
const [phonic, tracks] = await Promise.all([open(i2600), open(dsp206)]);
const sessions = new Map([[i2600, phonic], [dsp206, tracks]]);
const carry = (from: DeviceProfile, to: DeviceProfile, changed: CanonicalState = {}, options: Partial<TransferOptions> = {}) => {
  const [source, target] = [sessions.get(from), sessions.get(to)];
  if (source === undefined || target === undefined) throw new Error("no session");
  const state = { ...source.view, ...Object.fromEntries(Object.entries(changed).map(([path, values]) => [path, { ...source.view[path], ...values }])) };
  const description = describeUnit(from);
  return transfer({ description, state }, to, target.coverage, { ...sameChannels(description, to), levels: false, dynamics: false, ...options });
};

describe.each([["i2600 to DSP 206", i2600, dsp206], ["DSP 206 to i2600", dsp206, i2600]] as const)("%s", (_name, from, to) => {
  it("gives values the target takes, in one undo step", async () => {
    const session = await open(to);
    const before = session.view;
    const { state, taken } = carry(from, to, {}, { levels: true, dynamics: true });
    expect(taken).toBeGreaterThan(50);
    expect(session.restore(state)).toEqual({ ok: true });
    for (const [path, values] of Object.entries(state)) expect(session.view[path], path).toMatchObject(values);
    session.undo();
    expect(session.view).toEqual(before);
    expect(session.canUndo).toBe(false);
    await session.close();
  });
  it("never touches coupling, sources or anything of the unit itself", () => {
    const paths = Object.keys(carry(from, to, {}, { levels: true, dynamics: true }).state);
    expect(paths.filter((path) => path.startsWith("system.") || path.endsWith(".link") || path.includes("notch"))).toEqual([]);
  });
  it("leaves levels and thresholds alone unless asked", () => {
    const { state, left } = carry(from, to);
    const fields = Object.entries(state).flatMap(([path, values]) => Object.keys(values).map((field) => `${path}.${field}`));
    expect(fields.filter((field) => /threshold|ratio|makeup|muted|\.gain\.gain|levels/i.test(field))).toEqual([]);
    expect(left.filter(({ parameter }) => parameter?.endsWith("threshold"))).toEqual([]);
  });
  it("leaves a channel without a source as it is", () => {
    const { state } = carry(from, to, {}, { inputs: [undefined, 0], outputs: [] });
    expect(Object.keys(state).some((path) => path.startsWith("in.1."))).toBe(true);
    expect(Object.keys(state).filter((path) => !path.startsWith("in.1."))).toEqual([]);
  });
});

const peak = (gain: number, frequency = 1000) => ({ type: "peak", frequency, q: 2, gain, bypassed: false });
const flat = (path: string, count: number) => Object.fromEntries(Array.from({ length: count }, (_, n) => [`${path}.${n}`, peak(0)]));

describe("parametric bands", () => {
  it("take the used ones first and name the surplus", () => {
    // the DSP 206 has nine per output, the i2600 fewer
    const count = Object.keys(tracks.view).filter((path) => /^out\.0\.peq\.\d+$/.test(path)).length;
    const room = Object.keys(phonic.view).filter((path) => /^out\.0\.peq\.\d+$/.test(path)).length;
    expect(count).toBeGreaterThan(room);
    const last = carry(dsp206, i2600, { ...flat("out.0.peq", count), [`out.0.peq.${count - 1}`]: peak(-4) });
    expect(last.state["out.0.peq.0"]).toMatchObject({ gain: -4 });
    expect(last.left.filter(({ reason, strip }) => reason === "no-free-band" && strip.side === "output" && strip.index === 0)).toEqual([]);
    const all = carry(dsp206, i2600, Object.fromEntries(Array.from({ length: count }, (_, n) => [`out.0.peq.${n}`, peak(-n - 1)])));
    expect(all.left.filter(({ reason, strip }) => reason === "no-free-band" && strip.side === "output" && strip.index === 0)).toHaveLength(count - room);
  });
  it("switch off what the target has more of", () => {
    const room = Object.keys(tracks.view).filter((path) => /^out\.0\.peq\.\d+$/.test(path)).length;
    expect(carry(i2600, dsp206).state[`out.0.peq.${room - 1}`]).toEqual({ bypassed: true });
  });
  it("do not guess a missing shape", () => {
    const { state, left } = carry(dsp206, i2600, { ...flat("in.0.peq", 8), "in.0.peq.2": { type: "all-pass-1", frequency: 500 }, "in.0.peq.4": peak(-2) });
    expect(state["in.0.peq.0"]).toMatchObject({ type: "peak", gain: -2 });
    expect(left).toContainEqual({ strip: { side: "input", index: 0 }, block: "peq.2", type: "peqBand", parameter: "peq.band.type", from: "all-pass-1", reason: "no-option" });
  });
});

describe("limits", () => {
  it("end a value at the target's range and say so", () => {
    const { state, limited } = carry(dsp206, i2600, { "in.0.peq.0": { ...peak(-3), q: 128 } });
    const q = state["in.0.peq.0"]?.["q"];
    expect(q).toBeLessThan(128);
    expect(limited).toContainEqual(expect.objectContaining({ path: "in.0.peq.0", field: "q", from: 128, to: q }));
  });
  it("never turn a level into off, nor off into a level", () => {
    // both limiters are off at the upper end of their threshold, at +20 and at +16 dBu
    expect(carry(dsp206, i2600, { "out.0.limiter": { threshold: 20 } }, { dynamics: true }).state["out.0.limiter"]?.["threshold"]).toBe(16);
    expect(carry(dsp206, i2600, { "out.0.limiter": { threshold: 19 } }, { dynamics: true }).state["out.0.limiter"]?.["threshold"]).toBe(15.8);
    const level = carry(i2600, dsp206, { "out.0.limiter": { threshold: 20 } }, { dynamics: true });
    expect(level.state["out.0.limiter"]?.["threshold"]).toBe(19.5);
  });
  it("name a gate that was off and cannot be here", () => {
    const off = { "in.0.gate": { bypassed: true } };
    const reasons = (dynamics: boolean) => carry(i2600, dsp206, off, { dynamics }).left.filter(({ block, strip }) => block === "gate" && strip.index === 0).map(({ reason }) => reason);
    expect(reasons(true)).toEqual(["cannot-switch-off"]);
    expect(reasons(false)).toEqual([]);
  });
});

describe("equalizers", () => {
  it("of two running ones only the parametric fits a unit that runs one", () => {
    const { state, left } = carry(dsp206, i2600, { "in.0.geq": { bypassed: false }, "in.0.geq.5": { gain: 3 }, "in.0.peq": { bypassed: false }, "in.0.peq.0": peak(-3) });
    expect(state["in.0.eq"]).toEqual({ mode: "parametric", bypassed: false });
    expect(left).toContainEqual(expect.objectContaining({ block: "geq", reason: "one-equalizer" }));
  });
  it("graphic bands go to equal centres only", () => {
    const flatGeq = Object.fromEntries(Array.from({ length: 31 }, (_, n) => [`in.0.geq.${n}`, { gain: 0 }]));
    const flatPeq = flat("in.0.peq", 8);
    // 1 kHz exists on both, 20 Hz on the DSP 206 alone
    const { state, left } = carry(dsp206, i2600, { ...flatGeq, ...flatPeq, "in.0.geq": { bypassed: false }, "in.0.geq.17": { gain: 3 }, "in.0.geq.0": { gain: 2 } });
    expect(state["in.0.eq"]).toEqual({ mode: "graphic", bypassed: false });
    expect(Object.entries(state).filter(([path, { gain }]) => path.startsWith("in.0.geq.") && gain !== 0).map(([, values]) => values)).toEqual([{ gain: 3 }]);
    expect(left).toContainEqual(expect.objectContaining({ block: "geq.0", reason: "no-counterpart" }));
  });
});

describe("routing", () => {
  it("knows a sum of inputs from two single ones", () => {
    const sum = i2600.topology.routing.sources.findIndex(({ kind }) => kind === "sum");
    expect(carry(i2600, dsp206, { "matrix.0": { sources: [sum] } }).state["matrix.0"]).toEqual({ sources: [0, 1] });
    expect(carry(dsp206, i2600, { "matrix.0": { sources: [0, 1] } }).state["matrix.0"]).toEqual({ sources: [sum] });
  });
  it("follows swapped inputs", () => {
    expect(carry(dsp206, i2600, { "matrix.0": { sources: [0] } }, { inputs: [1, 0] }).state["matrix.0"]).toEqual({ sources: [1] });
  });
  it("stays where the number of channels differs or nothing feeds the output", () => {
    const description = { ...describeUnit(i2600), inputs: 4 };
    const { state, left } = transfer({ description, state: phonic.view }, dsp206, tracks.coverage, { inputs: [0, 1], outputs: [0], levels: false, dynamics: false });
    expect(state["matrix.0"]).toBeUndefined();
    expect(left).toContainEqual(expect.objectContaining({ block: "routing", reason: "routing" }));
    expect(carry(dsp206, i2600, { "matrix.0": { sources: [] } }).state["matrix.0"]).toBeUndefined();
  });
});
