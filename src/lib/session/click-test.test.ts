import { describe, expect, it } from "vitest";
import { profile as i2600 } from "../profiles/phonic-i2600.ts";
import { profile as dsp206 } from "../profiles/tracks-dsp206.ts";
import type { DeviceProfile } from "../profiles/types.ts";
import { CLICK_CASES, runClickTest, type ClickResult } from "./click-test.ts";
import { demoDevice } from "./demo.ts";
import { openSession } from "./device-session.ts";

const FLAT = { spikeDb: -60, atMs: 0, levelChangeDb: 0 };

describe.each([["i2600", i2600], ["DSP 206", dsp206]] as const)("click test, %s", (_name, profile: DeviceProfile) => {
  it("changes every value back and forth and leaves the unit as it was", async () => {
    const opened = await openSession({ profile, ...demoDevice(profile, (await profile.driver?.()) as never) });
    if (opened.kind !== "open") throw new Error(opened.reason);
    const { session } = opened;
    const start = structuredClone(session.view);
    const results: ClickResult[] = [];
    let changed = 0;
    const judge = async (change: () => void): Promise<typeof FLAT> => {
      const before = JSON.stringify(session.view);
      change();
      if (JSON.stringify(session.view) !== before) changed += 1;
      return FLAT;
    };
    const restored = await runClickTest({ session, judge, signal: new AbortController().signal, onResult: (result) => results.push(result), rounds: 1 });
    expect(results.filter(({ problem }) => problem !== undefined)).toEqual([]);
    expect(results.map(({ name }) => name)).toEqual(CLICK_CASES.map(({ name }) => name));
    expect(changed).toBe((CLICK_CASES.length - 1) * 2);
    expect(restored).toBe(true);
    expect(session.view).toEqual(start);
  }, 60_000);
});
