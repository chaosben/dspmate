/** The demo device has to behave like a device: whatever the UI may do, it does through the real session. */

import { describe, expect, it } from "vitest";
import { profile as i2600 } from "../profiles/phonic-i2600.ts";
import { profile as dsp206 } from "../profiles/tracks-dsp206.ts";
import type { DeviceProfile } from "../profiles/types.ts";
import { demoDevice, demoLock } from "./demo.ts";
import { writeSettings } from "./settings-file.ts";
import { openSession, type DeviceSession } from "./device-session.ts";

async function open(profile: DeviceProfile): Promise<DeviceSession> {
  const driver = await profile.driver?.();
  if (driver === undefined) throw new Error("no driver");
  const result = await openSession({ profile, ...demoDevice(profile, driver) });
  if (result.kind !== "open") throw new Error(result.reason);
  return result.session;
}
const settled = (session: DeviceSession): Promise<void> => expect.poll(() => !session.pending && session.status === "ready").toBe(true);

describe.each([["i2600", i2600], ["DSP 206", dsp206]] as const)("%s", (_name, profile) => {
  it("keeps edits, stores them and brings them back", async () => {
    const session = await open(profile);
    expect(session.presets).toHaveLength(profile.presets.slots.length);
    expect(session.change([{ path: "out.1.gain", values: { gain: -9 } }])).toEqual({ ok: true });
    await settled(session);
    expect(await session.operate({ kind: "store", slot: 5, name: "Show" })).toEqual({ ok: true });
    expect(session.presets[5]).toEqual({ empty: false, name: "Show" });

    session.undo();
    await settled(session);
    expect(session.view["out.1.gain"]).toEqual({ gain: 0 });
    expect(await session.operate({ kind: "recall", slot: 5 })).toEqual({ ok: true });
    expect(session.view["out.1.gain"]).toEqual({ gain: -9 });
    expect((await session.operate({ kind: "recall", slot: 6 })).ok).toBe(false);
    await session.close();
  });
  it("knows which preset is loaded and whether it was changed since", async () => {
    const session = await open(profile);
    expect(session.loaded).toEqual({ slot: 1, name: "Demo", changed: false });
    session.change([{ path: "out.1.gain", values: { gain: -9 } }]);
    expect(session.loaded?.changed).toBe(true);
    session.undo();
    expect(session.loaded?.changed).toBe(false);
    session.change([{ path: "out.1.gain", values: { gain: -9 } }]);
    await settled(session);
    await session.operate({ kind: "store", slot: 5, name: "Show" });
    expect(session.loaded).toEqual({ slot: 5, name: "Show", changed: false });
    await session.operate({ kind: "recall", slot: 1 });
    expect(session.loaded).toEqual({ slot: 1, name: "Demo", changed: false });
    const [outside = ""] = profile.presets.outside;
    session.change([outside.endsWith("display") ? { path: outside, values: { delayUnit: "ft" } } : { path: outside, values: { speech: 9 } }]);
    expect(session.loaded?.changed).toBe(false);
    await session.close();
  });
  it("asks for the password once locked, and carries it nowhere", async () => {
    const real = await profile.driver?.();
    if (real === undefined || profile.unlock === undefined) throw new Error("nothing to lock");
    const password = profile.unlock.charset === "digits" ? "271828" : "q7#Z";
    const lock = demoLock(profile);
    const connect = (given?: string) => openSession({ profile, ...demoDevice(profile, real, lock), ...(given === undefined ? {} : { password: given }) });
    const first = await connect();
    if (first.kind !== "open") throw new Error(first.reason);
    const { session } = first;
    session.change([{ path: "out.1.gain", values: { gain: -9 } }]);
    session.undo();
    expect(await session.operate({ kind: "lockUnit", password: "1" })).toMatchObject({ ok: false, error: { code: "field-out-of-range" } });
    expect(await session.operate({ kind: "lockUnit", password })).toEqual({ ok: true });
    expect(session.canUndo).toBe(false);
    expect(session.canRedo).toBe(true);
    expect(writeSettings(profile, session.view, new Date(0))).not.toContain(password);
    await session.close();
    expect(await connect()).toMatchObject({ kind: "refused", reason: "locked" });
    expect(await connect(profile.unlock.factoryPassword)).toMatchObject({ kind: "refused", reason: "rejected" });
    const again = await connect(password);
    if (again.kind !== "open") throw new Error(again.reason);
    if (profile.operations.unlockUnit !== undefined) {
      expect(again.session.lock?.unit).toBe(true);
      expect(await again.session.operate({ kind: "unlockUnit" })).toEqual({ ok: true });
      expect(again.session.lock?.unit).toBe(false);
    }
    await again.session.close();
    expect(await connect()).toMatchObject({ kind: "open" });
  });
  it("moves its meters, and a muted output shows no signal", async () => {
    const session = await open(profile);
    session.change([{ path: "out.0.mute", values: { muted: true } }]);
    session.setMetering(true);
    await expect.poll(() => session.meters.levels[profile.topology.inputs.length]).toBeNull();
    expect(session.meters.levels[0]).toBeTypeOf("number");
    await session.close();
  });
});

it("couples like the unit does", async () => {
  const session = await open(dsp206);
  session.change([{ path: "out.0.gain", values: { gain: -4 } }]);
  await settled(session);
  expect(await session.operate({ kind: "link", side: "output", indices: [0, 2] })).toEqual({ ok: true });
  expect(session.view["out.2.gain"]).toEqual({ gain: -4 });
  await session.close();
});

it("copies input A over B when it is switched to stereo", async () => {
  const session = await open(i2600);
  session.change([{ path: "in.0.gain", values: { gain: -4 } }]);
  session.change([{ path: "system.inputMode", values: { mode: "stereo" } }]);
  await settled(session);
  expect(session.view["in.1.gain"]).toEqual({ gain: -4 });
  await session.close();
});
