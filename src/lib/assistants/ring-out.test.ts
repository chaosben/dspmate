/** The assistant against a simulated room: the real session and driver, an invented unit, time run by the test. */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BlockChange, CanonicalState } from "../catalogue/index.ts";
import { profile as i2600 } from "../profiles/phonic-i2600.ts";
import { profile as dsp206 } from "../profiles/tracks-dsp206.ts";
import type { DeviceProfile } from "../profiles/types.ts";
import { demoDevice } from "../session/demo.ts";
import { openSession, type DeviceSession } from "../session/device-session.ts";
import type { AnyDriver } from "../protocol/driver.ts";
import type { Link } from "../transport/link.ts";
import { curveParts } from "../ui/strip-view.ts";
import { consequencesOf, equalizerOf, freeBands, loweringFrom, RingOut, suits, type RingOutOptions } from "./ring-out.ts";
import type { Listening } from "./signal-path.ts";
import { openRoom, type Mode, type Room, type RoomOptions } from "./room.ts";

const TICK_MS = 40;
// the same noise and the same programme in every run; a spy would keep each of the millions of calls
const { random } = Math;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"], now: 1_700_000_000_000 });
  let seed = 1;
  Math.random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
});
afterEach(() => {
  Math.random = random;
  vi.useRealTimers();
});

interface Rig { readonly session: DeviceSession; readonly room: Room; readonly start: CanonicalState; readonly unplug: () => void }

async function rig(profile: DeviceProfile, { changes = [], limiting, ...options }: Partial<RoomOptions> & { changes?: readonly BlockChange[]; limiting?: () => boolean } = {}): Promise<Rig> {
  const real = await profile.driver?.();
  if (real === undefined) throw new Error("no driver");
  const demo = demoDevice(profile, real);
  // the invented meters would light the limiter by chance
  const driver: AnyDriver = { ...demo.driver, meters: (answer) => ({ ...demo.driver.meters(answer), first: 0, levels: [], limiting: profile.topology.outputs.map(() => limiting?.() === true) }) };
  let lost: (reason: string) => void = () => {};
  const link: Link = { ...demo.link, onLost: (listener) => void (lost = listener as typeof lost) };
  const opening = openSession({ profile, driver, link });
  await vi.advanceTimersByTimeAsync(2000);
  const result = await opening;
  if (result.kind !== "open") throw new Error(result.reason);
  const { session } = result;
  if (changes.length > 0) expect(session.change(changes)).toEqual({ ok: true });
  session.setMetering(true);
  await vi.advanceTimersByTimeAsync(1000);
  const room = openRoom({
    profile, view: () => session.view, now: () => Date.now(),
    filters: (view, input, frequency) => {
      const strip = profile.topology.inputs[input];
      return strip === undefined ? 0 : curveParts(strip, view, `in.${input}`).reduce((sum, part) => sum + part.response(frequency), 0);
    },
    ...options,
  });
  return { session, room, start: session.view, unplug: () => lost("unplugged") };
}

const CABLES: Listening = { at: "inputs", wiring: [0, 1] };
/** The simulated measurement microphone follows the inputs. */
const MICROPHONE: Listening = { at: "room", channel: 2 };
const begin = ({ session, room }: Rig, options: Partial<RingOutOptions> = {}): RingOut =>
  new RingOut({ session, source: room, listening: CABLES, inputs: [0, 1], outputs: [0, 1, 2, 3, 4, 5], reserveDb: 6, maxFilters: 6, now: () => Date.now(), ...options });

async function run(assistant: RingOut, until: (assistant: RingOut) => boolean = ({ state }) => state.phase === "finished", seconds = 240): Promise<void> {
  for (let n = 0; n < (seconds * 1000) / TICK_MS && !until(assistant); n += 1) {
    await vi.advanceTimersByTimeAsync(TICK_MS);
    assistant.tick();
  }
  expect(until(assistant), JSON.stringify(assistant.state)).toBe(true);
}
const finished = ({ state }: RingOut): boolean => state.phase === "finished";
const gains = (view: CanonicalState) => [0, 1, 2, 3, 4, 5].map((n) => view[`out.${n}.gain`]?.["gain"]);
const bandsOf = (profile: DeviceProfile, view: CanonicalState, input: number) => {
  const equalizer = equalizerOf(profile, input);
  return Array.from({ length: equalizer?.count ?? 0 }, (_, n) => view[`${equalizer?.path}.${n}`] ?? {});
};

const ONE: readonly Mode[] = [{ input: 0, frequency: 2517, marginDb: 2, loopMs: 14 }];

describe.each([["i2600", i2600], ["DSP 206", dsp206]] as const)("%s", (_name, profile) => {
  it("rings a room out to the wanted reserve and leaves everything else as it was", async () => {
    const at = await rig(profile);
    const free = freeBands(at.start, equalizerOf(profile, 0) ?? (undefined as never));
    const assistant = begin(at);
    let loudest = -Infinity;
    await run(assistant, (now) => {
      loudest = Math.max(loudest, ...at.room.tones);
      return finished(now);
    });
    const { state } = assistant;
    expect(state).toMatchObject({ outcome: "reached", quietAt: 6 });
    expect(state.limitBefore).toBeLessThanOrEqual(3);
    // never as loud as the mixer can get
    expect(loudest).toBeLessThan(-6);
    const { session, start } = at;
    expect(session.pending).toBe(false);
    expect(gains(session.view)).toEqual(gains(start));
    for (const wanted of [2517, 803, 4140, 317]) expect(state.filters.some(({ input, frequency }) => input === 0 && Math.abs(frequency / wanted - 1) < 0.02), `${wanted} Hz`).toBe(true);
    for (const { path, gain } of state.filters) {
      expect(gain).toBeLessThan(0);
      expect(gain).toBeGreaterThanOrEqual(-12);
      if (path.startsWith("in.0.")) expect(free).toContain(path);
    }
    // bands in use before are untouched
    bandsOf(profile, start, 0).forEach((band, n) => {
      if (band["gain"] !== 0 && band["bypassed"] !== true) expect(bandsOf(profile, session.view, 0)[n]).toEqual(band);
    });
    expect(session.reserved).toBe(false);

    session.undo();
    expect(session.view).toEqual(start);
    session.redo();
    expect(session.restore(assistant.before)).toEqual({ ok: true });
    expect(session.view).toEqual(start);
  }, 60_000);

  it("sets no filter where another microphone is merely loud at that frequency", async () => {
    const at = await rig(profile, { modes: ONE, extra: (channel) => (channel === 1 ? 0.6 * (Math.random() - 0.5) : 0) });
    const assistant = begin(at);
    await run(assistant);
    expect(assistant.state.outcome).toBe("reached");
    expect(new Set(assistant.state.filters.map(({ input }) => input))).toEqual(new Set([0]));
  }, 60_000);

  it.each([["Y cables", CABLES], ["a measurement microphone", MICROPHONE]] as const)("puts the same filter into coupled inputs once, with %s", async (_way, listening) => {
    const link = profile.links.find(({ side }) => side === "input")?.membership;
    const at = await rig(profile, { modes: ONE, ...(link?.kind === "modeSelected" ? { changes: [{ path: link.path, values: { [link.field]: link.value } }] } : {}) });
    if (link?.kind === "userSelected") {
      const coupling = at.session.operate({ kind: "link", side: "input", indices: [0, 1] });
      await vi.advanceTimersByTimeAsync(1000);
      expect(await coupling).toEqual({ ok: true });
    }
    const assistant = begin(at, { listening });
    await run(assistant, ({ state }) => state.filters.length > 0);
    expect(assistant.state.filters.map(({ input, gain }) => [input, gain])).toEqual([[0, -3], [1, -3]]);
    await run(assistant);
    expect(assistant.state.outcome).toBe("reached");
    expect(new Set(assistant.state.filters.map(({ input }) => input))).toEqual(new Set([0, 1]));
    expect(bandsOf(profile, at.session.view, 1)).toEqual(bandsOf(profile, at.session.view, 0));
  }, 60_000);

  it("with a measurement microphone: the same filters in every chosen input", async () => {
    const at = await rig(profile);
    const assistant = begin(at, { listening: MICROPHONE });
    await run(assistant);
    const { state } = assistant;
    // each of the room's six frequencies takes a band in both inputs; one unit has only five free
    const free = freeBands(at.start, equalizerOf(profile, 0) ?? (undefined as never)).length;
    expect(state).toMatchObject({ outcome: free < 6 ? "bands-used" : "reached", spared: 0 });
    const of = (input: number) => state.filters.filter((filter) => filter.input === input).map(({ frequency, q, gain }) => ({ frequency, q, gain }));
    expect(of(0)).toEqual(of(1));
    for (const wanted of [2517, 803, 1262]) expect(state.filters.some(({ frequency }) => Math.abs(frequency / wanted - 1) < 0.02), `${wanted} Hz`).toBe(true);
    expect(gains(at.session.view)).toEqual(gains(at.start));
    expect(at.session.restore(assistant.before)).toEqual({ ok: true });
    expect(at.session.view).toEqual(at.start);
  }, 60_000);

  it("with a measurement microphone: an input that was not chosen stays as it is", async () => {
    const at = await rig(profile, { modes: ONE });
    const assistant = begin(at, { listening: MICROPHONE, inputs: [0] });
    await run(assistant);
    expect(assistant.state.outcome).toBe("reached");
    expect(assistant.state.filters.length).toBeGreaterThan(0);
    expect(bandsOf(profile, at.session.view, 1)).toEqual(bandsOf(profile, at.start, 1));
  }, 60_000);

  it("suits, and says what a run would change", async () => {
    expect(suits(profile)).toBe(true);
    const { start } = await rig(profile);
    expect(consequencesOf(profile, start, [0, 1])).toEqual([]);
  });
});

describe("ways out", () => {
  const ringing = ({ state }: RingOut): boolean => state.phase === "pulled";
  const raised = ({ state }: RingOut): boolean => state.raiseDb >= 1;

  it.each(["stopped", "hidden"] as const)("%s: back to the start level", async (why) => {
    const at = await rig(dsp206, { modes: ONE });
    const kept: unknown[] = [];
    const assistant = begin(at, { keep: (start) => kept.push(start) });
    await run(assistant, raised);
    expect(gains(at.session.view)).not.toEqual(gains(at.start));
    assistant.stop(why);
    await run(assistant, finished, 2);
    expect(assistant.state.outcome).toBe(why);
    expect(gains(at.session.view)).toEqual(gains(at.start));
    expect(kept).toEqual([Object.fromEntries(gains(at.start).map((gain, n) => [`out.${n}.gain`, gain])), undefined]);
  });
  it("the audio stops", async () => {
    const at = await rig(dsp206, { modes: ONE });
    const assistant = begin(at);
    await run(assistant, raised);
    at.room.end();
    await run(assistant, finished, 2);
    expect(assistant.state.outcome).toBe("audio-lost");
    expect(gains(at.session.view)).toEqual(gains(at.start));
  });
  it("the link to the unit breaks: the start level stays remembered", async () => {
    const at = await rig(dsp206, { modes: ONE });
    const kept: unknown[] = [];
    const assistant = begin(at, { keep: (start) => kept.push(start) });
    await run(assistant, raised);
    at.unplug();
    await run(assistant, finished, 12);
    expect(assistant.state.outcome).toBe("link-lost");
    expect(kept).toHaveLength(1);
  });
  it("a limiter begins to work", async () => {
    let limiting = false;
    const at = await rig(dsp206, { modes: [], limiting: () => limiting });
    const assistant = begin(at);
    await run(assistant, raised);
    limiting = true;
    await run(assistant, finished, 5);
    expect(assistant.state.outcome).toBe("limited");
    expect(gains(at.session.view)).toEqual(gains(at.start));
  });
  it("an output reaches the end of its range", async () => {
    const at = await rig(dsp206, { modes: [], changes: [{ path: "out.2.gain", values: { gain: 10 } }] });
    const assistant = begin(at);
    await run(assistant);
    expect(assistant.state).toMatchObject({ outcome: "range-end", quietAt: 2 });
    expect(at.session.view["out.2.gain"]).toEqual({ gain: 10 });
  });
  it("no more bands may be used", async () => {
    const at = await rig(dsp206);
    const assistant = begin(at, { maxFilters: 1 });
    await run(assistant);
    expect(assistant.state.outcome).toBe("bands-used");
    expect(assistant.state.filters.filter(({ input }) => input === 0)).toHaveLength(1);
    expect(gains(at.session.view)).toEqual(gains(at.start));
  }, 30_000);
  it("a tone grows whatever the outputs do: the inputs are muted", async () => {
    let from: number | undefined;
    const at = await rig(dsp206, { modes: [], extra: (_, seconds) => (from === undefined ? 0 : 10 ** (Math.min(-6, -80 + 14 * (seconds - from)) / 20) * Math.sin(2 * Math.PI * 900 * seconds)) });
    const assistant = begin(at);
    await run(assistant, raised);
    from = at.room.time;
    await run(assistant, finished, 30);
    expect(assistant.state.outcome).toBe("stubborn");
    expect(at.session.view["in.0.mute"]).toEqual({ muted: true });
    expect(gains(at.session.view)).toEqual(gains(at.start));
  });
  it("nothing to raise or nothing to hear: it does not begin", async () => {
    const at = await rig(dsp206);
    expect(begin(at, { listening: { at: "inputs", wiring: [undefined, undefined] } }).state).toMatchObject({ phase: "finished", outcome: "refused" });
    expect(begin(at, { outputs: [] }).state).toMatchObject({ phase: "finished", outcome: "refused" });
    expect(at.session.reserved).toBe(false);
  });
  it("takes the unit for itself while it runs", async () => {
    const at = await rig(dsp206, { modes: ONE });
    const assistant = begin(at);
    await run(assistant, ringing);
    expect(at.session.change([{ path: "out.0.gain", values: { gain: 3 } }]).ok).toBe(false);
    expect(at.session.undo().ok).toBe(false);
    assistant.stop();
    await run(assistant, finished, 3);
    expect(at.session.change([{ path: "out.0.gain", values: { gain: 3 } }])).toEqual({ ok: true });
  });
});

describe("after a lost link", () => {
  const start = { "out.0.gain": -3, "out.1.gain": 0, "out.2.gain": -20 };
  const note = (at = 1000) => JSON.stringify({ model: "X", at, start });
  const view = { "out.0.gain": { gain: 1.5 }, "out.1.gain": { gain: -4 }, "out.2.gain": { gain: 0 } };
  it("lowers what is raised, never raises, and leaves alone what no run has done", () => {
    expect(loweringFrom(note(), "X", view, 2000)).toEqual([{ path: "out.0.gain", values: { gain: -3 } }]);
  });
  it("leaves another model, an old note and a damaged one", () => {
    expect(loweringFrom(note(), "Y", view, 2000)).toBeUndefined();
    expect(loweringFrom(note(), "X", view, 1000 + 13 * 3600 * 1000)).toEqual([]);
    for (const broken of ["{", "null", '{"model":"X"}', '{"model":"X","at":1,"start":null}']) expect(loweringFrom(broken, "X", view, 2000) ?? []).toEqual([]);
  });
});

describe("judgement", () => {
  it("spares a held note and still finds the feedback", async () => {
    const at = await rig(dsp206, { modes: ONE, extra: (channel, seconds) => (channel === 0 && seconds > 6 && seconds < 14 ? 0.03 * Math.sin(2 * Math.PI * 700 * seconds) : 0) });
    const assistant = begin(at);
    await run(assistant);
    expect(assistant.state.outcome).toBe("reached");
    expect(assistant.state.spared).toBeGreaterThan(0);
    expect(assistant.state.filters.every(({ frequency }) => Math.abs(frequency / 2517 - 1) < 0.02)).toBe(true);
  }, 30_000);
  it("sets nothing in a room that does not ring", async () => {
    const at = await rig(dsp206, { modes: [] });
    const assistant = begin(at);
    await run(assistant);
    expect(assistant.state).toMatchObject({ outcome: "reached", filters: [], limitBefore: undefined, quietAt: 6 });
    expect(at.session.view).toEqual(at.start);
  });
  it("copes with a room that rings at the start level already", async () => {
    const at = await rig(dsp206, { modes: [{ input: 0, frequency: 1000, marginDb: -1, loopMs: 15 }] });
    const assistant = begin(at);
    await run(assistant);
    expect(assistant.state).toMatchObject({ outcome: "reached", limitBefore: 0 });
  }, 30_000);
  it("switches from the graphic to the parametric equalizer, pauses the unit's own search, and says so before", async () => {
    const at = await rig(i2600, {
      modes: ONE,
      changes: [
        { path: "in.0.eq", values: { mode: "graphic", bypassed: false } }, { path: "in.0.geq.3", values: { gain: -4 } },
        { path: "in.0.insert", values: { mode: "feedback-eliminator" } }, { path: "in.0.feedback", values: { active: true } },
      ],
    });
    expect(consequencesOf(i2600, at.start, [0])).toEqual([
      { kind: "graphic-off", input: 0 }, { kind: "curve-on", input: 0 }, { kind: "eliminator-paused", input: 0 },
    ]);
    const assistant = begin(at, { inputs: [0] });
    await run(assistant, ({ state }) => state.phase === "listening");
    expect(at.session.view["in.0.eq"]).toMatchObject({ mode: "parametric" });
    expect(at.session.view["in.0.feedback"]).toMatchObject({ active: false });
    await run(assistant);
    expect(assistant.state.outcome).toBe("reached");
    expect(at.session.view["in.0.feedback"]).toMatchObject({ active: true });
    expect(at.session.restore(assistant.before)).toEqual({ ok: true });
    expect(at.session.view).toEqual(at.start);
  }, 30_000);
});

describe("in the room", () => {
  const heldNote = (channel: number, seconds: number): number => (channel === 0 && seconds > 6 && seconds < 14 ? 0.1 * Math.sin(2 * Math.PI * 700 * seconds) : 0);
  it("spares a held note although it gets quieter with the outputs", async () => {
    const at = await rig(dsp206, { modes: [], extra: heldNote });
    const assistant = begin(at, { listening: MICROPHONE });
    await run(assistant);
    expect(assistant.state).toMatchObject({ outcome: "reached", filters: [] });
    expect(assistant.state.spared).toBeGreaterThan(0);
  }, 30_000);
  it.each([["long reverberation", { reverbS: 4 }], ["a noisy audience", { extra: (channel: number) => (channel === 2 ? 0.06 * (Math.random() - 0.5) : 0) }]] as const)("finds feedback in spite of %s", async (_name, options) => {
    const at = await rig(dsp206, { modes: ONE, ...options });
    const assistant = begin(at, { listening: MICROPHONE });
    await run(assistant);
    expect(assistant.state).toMatchObject({ outcome: "reached", spared: 0 });
    expect(assistant.state.filters.length).toBeGreaterThan(0);
    expect(assistant.state.filters.every(({ frequency }) => Math.abs(frequency / 2517 - 1) < 0.02)).toBe(true);
  }, 30_000);
});
