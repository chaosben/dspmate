import { describe, expect, it } from "vitest";
import { profile as i2600 } from "../profiles/phonic-i2600.ts";
import { profile as dsp206 } from "../profiles/tracks-dsp206.ts";
import type { DeviceProfile } from "../profiles/types.ts";
import { runAcceptance, type StepResult } from "./acceptance.ts";
import { demoDevice } from "./demo.ts";
import { openSession, type DeviceSession } from "./device-session.ts";

/** The demo device keeps its state only as long as its link, so "reopening" re-reads the same session. */
async function open(profile: DeviceProfile): Promise<DeviceSession> {
  const driver = await profile.driver?.();
  if (driver === undefined) throw new Error("no driver");
  const result = await openSession({ profile, ...demoDevice(profile, driver) });
  if (result.kind !== "open") throw new Error(result.reason);
  return result.session;
}

describe.each([["i2600", i2600], ["DSP 206", dsp206]] as const)("%s", (_name, profile) => {
  it("walks every round and leaves the device as it was", async () => {
    const session = await open(profile);
    const start = structuredClone(session.view);
    const steps: StepResult[] = [];
    const result = await runAcceptance({ session, reopen: async () => session, signal: new AbortController().signal, onStep: (step) => steps.push(step) });
    expect(steps.filter((step) => step.problem !== undefined || step.deviations.length > 0)).toEqual([]);
    expect(result).toMatchObject({ restored: true, stopped: false });
    expect(session.view).toEqual(start);
  }, 120_000);

  it("restores even when it is called off", async () => {
    const session = await open(profile);
    const start = structuredClone(session.view);
    const stop = new AbortController();
    const result = await runAcceptance({ session, reopen: async () => session, signal: stop.signal, onStep: () => stop.abort() });
    expect(result).toMatchObject({ restored: true, stopped: true });
    expect(result.steps.map(({ name }) => name)).toEqual(["round 1", "restore", "reconnect"]);
    expect(session.view).toEqual(start);
  }, 60_000);
});
