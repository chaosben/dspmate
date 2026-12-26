import { describe, expect, it } from "vitest";
import { profile as i2600 } from "../profiles/phonic-i2600.ts";
import { profile as dsp206 } from "../profiles/tracks-dsp206.ts";
import { demoDevice } from "./demo.ts";
import { openSession } from "./device-session.ts";
import { describe as describeUnit, readSettings, writeSettings } from "./settings-file.ts";

const NOW = new Date("2026-12-25T12:00:00Z");
const open = async (profile: typeof dsp206) => {
  const driver = await profile.driver?.();
  if (driver === undefined) throw new Error("no driver");
  const result = await openSession({ profile, ...demoDevice(profile, driver) });
  if (result.kind !== "open") throw new Error(result.reason);
  return result.session;
};

describe.each([["i2600", i2600], ["DSP 206", dsp206]] as const)("%s", (_name, profile) => {
  it("reads back what it wrote", async () => {
    const session = await open(profile);
    const text = writeSettings(profile, session.view, NOW);
    expect(readSettings(text, profile, session.coverage)).toEqual({ kind: "same-model", state: session.view, ignored: [] });
    await session.close();
  });
});

describe("a file from elsewhere", async () => {
  const { coverage } = await open(dsp206).then(async (session) => {
    await session.close();
    return session;
  });
  const read = (change: object) => readSettings(JSON.stringify({ format: "dspconfig-settings", version: 1, manufacturer: "t.racks", model: "DSP 206", state: {}, ...change }), dsp206, coverage);

  it("carries an infinite ratio through JSON", () => {
    const state = { "out.0.compressor": { ratio: Number.POSITIVE_INFINITY } };
    expect(readSettings(writeSettings(dsp206, state, NOW), dsp206, coverage)).toEqual({ kind: "same-model", state, ignored: [] });
  });
  it("is refused when it is none, too new or for another model", () => {
    expect(readSettings("hello", dsp206, coverage)).toEqual({ kind: "problem", problem: "not-a-settings-file" });
    expect(readSettings("null", dsp206, coverage)).toEqual({ kind: "problem", problem: "not-a-settings-file" });
    expect(read({ state: [] })).toEqual({ kind: "problem", problem: "not-a-settings-file" });
    expect(read({ version: 2 })).toEqual({ kind: "problem", problem: "newer-version" });
    expect(read({ model: "DSP 408" })).toEqual({ kind: "other-model", manufacturer: "t.racks", model: "DSP 408", state: {} });
  });
  it("loses only the entries this model does not have", () => {
    expect(read({ state: { "in.0.gain": { gain: -3, warmth: 2 }, "in.1.gain": { gain: null }, "in.9.gain": { gain: 0 }, constructor: { gain: 0 } } })).toEqual({
      kind: "same-model",
      state: { "in.0.gain": { gain: -3 }, "in.1.gain": {} },
      ignored: ["in.0.gain.warmth", "in.1.gain.gain", "in.9.gain", "constructor"],
    });
    const polluted = readSettings('{"format":"dspconfig-settings","version":1,"manufacturer":"t.racks","model":"DSP 206","state":{"__proto__":{"gain":1}}}', dsp206, coverage);
    expect(polluted).toEqual({ kind: "same-model", state: {}, ignored: ["__proto__"] });
  });
  it("brings the description of a model the app may not know", () => {
    const text = writeSettings(i2600, { "in.0.gain": { gain: -3 } }, NOW);
    expect(readSettings(text, dsp206, coverage)).toEqual({ kind: "other-model", manufacturer: "PHONIC", model: "i2600", state: { "in.0.gain": { gain: -3 } }, description: describeUnit(i2600) });
    expect(JSON.parse(text)).toMatchObject({ format: "dspmate-settings", version: 2, description: { blocks: { "in.0.gain": { type: "gain", fields: { gain: { parameter: "gain", unit: "dB", limits: { kind: "range" } } } } } } });
  });
  it("leaves out what it cannot make sense of in a description", () => {
    const description = { inputs: 1, outputs: 1, sources: [{ kind: "strip", input: 0 }, 7], blocks: { "in.0.gain": { type: "gain", fields: 3 }, "in.0.warmth": { type: "warmth" }, x: null } };
    expect(read({ format: "dspmate-settings", version: 2, model: "X", description })).toMatchObject({ description: { inputs: 1, outputs: 1, sources: [{ kind: "strip", input: 0 }, { kind: "sum", of: [] }], blocks: { "in.0.gain": { type: "gain", sentinels: {} } } } });
    expect(read({ format: "dspmate-settings", version: 2, model: "X", description: { inputs: 1e9, outputs: 1, blocks: {} } })).not.toHaveProperty("description");
    expect(read({ format: "dspmate-settings", version: 3 })).toEqual({ kind: "problem", problem: "newer-version" });
  });
});
