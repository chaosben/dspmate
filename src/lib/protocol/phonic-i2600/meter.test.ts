/**
 * Meter scaling tests. The raw values are the measured plateaus from
 * 2026-09-02_02_level_status.log, whose log sheet records four known input levels 6 dB apart.
 */

import { describe, expect, it } from "vitest";
import { parseHex } from "../hex.ts";
import { METER_CHANNELS, meterChannel, meterDbToRaw, meterRawToDb, meterWords } from "./meter.ts";

/**
 * The fit from protocol/parameters.md. **`A` belongs to the measurement rig**, not to the device — it
 * lives in this test as a fixture, exactly where a rig constant is allowed to live, and must not
 * appear in a profile.
 */
const RIG_INPUT_1 = { a: 6399, c: -86.9 };
const RIG_OUTPUT_1 = { a: 5851, c: -2.8 };

describe("the poll payload is four big-endian words", () => {
  it("decodes values a byte-wise reading cannot explain", () => {
    expect(meterWords(parseHex("07 8a 00 00 07 5a 00 00"))).toEqual([0x078a, 0x0000, 0x075a, 0x0000]);
  });

  it("returns four words for the eight payload bytes", () => {
    expect(meterWords(parseHex("ff ff ff ff ff ff ff ff"))).toEqual([0xffff, 0xffff, 0xffff, 0xffff]);
  });
});

describe("raw ↔ dB is amplitude-linear", () => {
  it("recovers the four calibrated input levels", () => {
    // Nominal −10 / −16 / −22 / −28 dBFS.
    for (const [raw, db] of [[1937, -10], [926, -16], [422, -22], [168, -28]] as const) {
      expect(meterRawToDb(raw, RIG_INPUT_1) ?? Number.NaN).toBeCloseTo(db, 1);
    }
  });

  it("recovers them on output 1 too, with the output calibration", () => {
    for (const [raw, db] of [[1847, -10], [925, -16], [463, -22], [229, -28]] as const) {
      expect(meterRawToDb(raw, RIG_OUTPUT_1) ?? Number.NaN).toBeCloseTo(db, 1);
    }
  });

  it("puts output 3 on output 1's calibration, which is why the outputs share one", () => {
    // 2026-09-02_04: output 3 unmuted with a −12 dBFS input settles at 1467.
    expect(meterRawToDb(1467, RIG_OUTPUT_1) ?? Number.NaN).toBeCloseTo(-12, 1);
  });

  it("halves the count per 6 dB instead of stepping by a constant", () => {
    const at = (db: number): number => meterDbToRaw(db, { a: RIG_INPUT_1.a, c: 0 });
    expect(at(-10) / at(-16)).toBeCloseTo(2, 2);
    expect(at(-16) / at(-22)).toBeCloseTo(2, 2);
  });

  it("round-trips across the range the fit covers", () => {
    for (const db of [-30, -28, -22, -16, -10, -6, 0, 2]) {
      const raw = meterDbToRaw(db, RIG_INPUT_1);
      expect(meterRawToDb(raw, RIG_INPUT_1) ?? Number.NaN).toBeCloseTo(db, 6);
    }
  });

  it("holds three weeks later on an independent capture, from −50 to −6 dBFS on output 1", () => {
    // 2026-09-27_246: plateau medians of a 1 kHz staircase played by the rig host into IN A.
    for (const [raw, db] of [[16, -50], [55, -40], [181, -30], [579, -20], [1846, -10], [2927, -6]] as const) {
      expect(meterRawToDb(raw, RIG_OUTPUT_1) ?? Number.NaN).toBeCloseTo(db, 0);
    }
    // Input 1 on the same capture, where the fit was made to hold: −30 … −6 dBFS.
    for (const [raw, db] of [[115, -30], [552, -20], [1934, -10], [3084, -6]] as const) {
      expect(meterRawToDb(raw, RIG_INPUT_1) ?? Number.NaN).toBeCloseTo(db, 0);
    }
  });

  it("does not describe input 1 below about −30 dBFS", () => {
    // 2026-09-27_246: input 1 reads 15…16 at −40 dBFS and 1…2 at −50, where the fit predicts a
    // negative count. C = −86.9 is a local fit over −30 … −6, not an offset of the meter.
    expect(meterRawToDb(15, RIG_INPUT_1) ?? Number.NaN).toBeGreaterThan(-37);
    // 2026-09-27_263 walked the bend in 2 dB steps: monotonic, but ≈×1.5 per step all the way up
    // to −30 dBFS, so no single affine law covers input 1 below −30.
    const low = [2, 2, 3, 6, 8, 16, 23, 35, 52, 80.5, 118]; // −50 … −30 dBFS
    for (let i = 1; i < low.length; i += 1) expect(low[i]).toBeGreaterThanOrEqual(low[i - 1] ?? 0);
    expect(meterDbToRaw(-40, RIG_INPUT_1)).toBeLessThan(0);
    expect(meterRawToDb(meterDbToRaw(-40, RIG_INPUT_1), RIG_INPUT_1)).toBeNull();
    // The output fit, with C = −2.8, reaches much further down before it gives up.
    expect(meterRawToDb(meterDbToRaw(-40, RIG_OUTPUT_1), RIG_OUTPUT_1) ?? Number.NaN).toBeCloseTo(-40, 6);
  });

  it("reports no signal as a state of its own, not as a level", () => {
    // With C = −86.9 the formula would happily return about −37 dB for a raw 0.
    expect(meterRawToDb(0, RIG_INPUT_1)).toBeNull();
    expect(meterRawToDb(1, RIG_OUTPUT_1)).not.toBeNull();
    // At or below C the logarithm has nothing to say either.
    expect(meterRawToDb(2, { a: 6399, c: 5 })).toBeNull();
  });

  it("refuses a calibration that describes no scale", () => {
    expect(() => meterRawToDb(1000, { a: 0, c: 0 })).toThrow(RangeError);
  });
});

describe("channel numbering", () => {
  it("covers the device's 2 in / 6 out in the protocol's own numbering", () => {
    expect(METER_CHANNELS.map((channel) => channel.label)).toEqual([
      "in 1",
      "in 2",
      "out 1",
      "out 2",
      "out 3",
      "out 4",
      "out 5",
      "out 6",
    ]);
  });

  it("keeps visible which channels were pinned by a signal and which by position", () => {
    const verified = METER_CHANNELS.filter((channel) => channel.evidence === "verified");
    // 0, 2, 4: 2026-09-02; 3, 5, 6, 7: one output at a time lit by input A, every other word at 0
    // (2026-09-27_256, _260, _250, _253); 1: the signal moved to IN B, in 2 = 556 beside out 2 = 586
    // and every other word at 0 (2026-09-27_296).
    expect(verified.map((channel) => channel.index)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
  });

  it("has nothing to say about a ninth channel", () => {
    expect(meterChannel(8)).toBeUndefined();
  });
});
