/**
 * The scalings against protocol/parameters.md, "Bindings" `[verified]`.
 *
 * Every point asserted here was measured on the device: the operator set a value the software
 * displayed, and the frame carried the raw byte. The table in each test is the capture list, so a
 * changed constant fails against evidence rather than against a previous guess.
 */

import { describe, expect, it } from "vitest";
import {
  DELAY_COARSE,
  DELAY_FINE_MAX,
  DELAY_FINE_MS,
  DELAY_FINE_MS_CONTESTED,
  GEQ_BAND_GAIN,
  INPUT_GAIN,
  OUTPUT_GAIN,
  PEQ_BAND_GAIN,
  PEQ_FREQUENCY,
  PEQ_Q,
  delayMaxMs,
  delayToRaw,
  isQuantized,
  physicalRange,
  physicalToRaw,
  rawToDelayMs,
  rawToPhysical,
} from "./scaling.ts";

describe("GEQ band gain — raw = 24 + 2·dB", () => {
  // dB, raw, the capture that produced the pair.
  const POINTS: readonly [number, number, string][] = [
    [-12, 0, "2026-09-03_06_in_a_geq_b1_to_minus12, line 3335"],
    [0, 24, "2026-09-03_07_in_a_geq_b1_to_zero, line 3878"],
    [0.5, 25, "2026-09-03_02_in_a_geq_b1_up_one_step, line 2478"],
    [3, 30, "2026-09-03_08_in_a_geq_b2_to_plus3, line 1634 (band 2)"],
    [12, 48, "2026-09-03_05_in_a_geq_b1_to_plus12, line 237"],
  ];

  for (const [dB, raw, source] of POINTS) {
    it(`${dB} dB ↔ raw ${raw} — ${source}`, () => {
      expect(physicalToRaw(GEQ_BAND_GAIN, dB)).toBe(raw);
      expect(rawToPhysical(GEQ_BAND_GAIN, raw)).toBeCloseTo(dB, 10);
    });
  }

  it("spans exactly the manual's ±12 dB in 0.5 dB steps", () => {
    expect(physicalRange(GEQ_BAND_GAIN)).toEqual({ min: -12, max: 12 });
    expect(GEQ_BAND_GAIN.step).toBe(0.5);
    // 49 positions with flat exactly in the middle — the property that made 24 the predicted centre.
    expect(GEQ_BAND_GAIN.rawMax - GEQ_BAND_GAIN.rawMin + 1).toBe(49);
    expect(physicalToRaw(GEQ_BAND_GAIN, 0)).toBe((GEQ_BAND_GAIN.rawMin + GEQ_BAND_GAIN.rawMax) / 2);
  });

  it("refuses a value outside the range instead of clamping it", () => {
    // A value beyond the range is an error:
    // a clamped value is one the caller believes it set and the device did not.
    expect(() => physicalToRaw(GEQ_BAND_GAIN, 12.5)).toThrow(/outside -12…12 dB/);
    expect(() => physicalToRaw(GEQ_BAND_GAIN, -12.5)).toThrow(/outside -12…12 dB/);
  });

  it("knows which values sit on the device's grid", () => {
    expect(isQuantized(GEQ_BAND_GAIN, 0.5)).toBe(true);
    expect(isQuantized(GEQ_BAND_GAIN, 0.25)).toBe(false);
    // A value between steps still encodes — to the nearest step, never to a raw the device lacks.
    expect(physicalToRaw(GEQ_BAND_GAIN, 0.3)).toBe(25);
  });
});

describe("output gain — raw = 10·(dB + 40)", () => {
  const POINTS: readonly [number, number, string][] = [
    [-40, 0, "2026-09-03_13_out1_gain_to_minus15, line 2699"],
    [-15, 250, "2026-09-03_13_out1_gain_to_minus15, line 2529"],
    [-6, 340, "2026-09-03_10_out1_gain_to_minus6, line 1127"],
    [15, 550, "2026-09-03_12_out1_gain_to_plus15, line 176"],
  ];

  for (const [dB, raw, source] of POINTS) {
    it(`${dB} dB ↔ raw ${raw} — ${source}`, () => {
      expect(physicalToRaw(OUTPUT_GAIN, dB)).toBe(raw);
      expect(rawToPhysical(OUTPUT_GAIN, raw)).toBeCloseTo(dB, 10);
    });
  }

  it("settles manual contradiction A1 by its range", () => {
    // Menu tree p. 8 says -15…+15 dB, prose p. 24 says -40…+15 dB. The raw range 0…550 at 0.1 dB
    // per count fits the prose exactly and fits no other pair of bounds — and the tool sent -40.0 dB
    // without clamping. Two independent lines of evidence, same answer.
    expect(physicalRange(OUTPUT_GAIN)).toEqual({ min: -40, max: 15 });
    expect(OUTPUT_GAIN.step).toBeCloseTo(0.1, 10);
    expect(() => physicalToRaw(OUTPUT_GAIN, -40.1)).toThrow(/outside -40…15 dB/);
  });

  it("reads back the 0 dB value the baseline image held", () => {
    // 2026-09-03_01 read 0x0111 = 0x90 = 144 with every output at 0.0 dB. Under this law the value
    // is 400 = 0x0190, whose low byte is 0x90 — which is what put the high byte hunt on the map.
    const raw = physicalToRaw(OUTPUT_GAIN, 0);
    expect(raw).toBe(400);
    expect(raw & 0xff).toBe(0x90);
    expect((raw >> 8) & 0xff).toBe(0x01);
  });

  it("needs 16 bits: the top of the range does not fit in a byte", () => {
    // The reason the value is split across two payload bytes at all, and the reason the memory has
    // its low byte in the output record and its high byte in the trailing block.
    expect(OUTPUT_GAIN.rawMax).toBeGreaterThan(0xff);
  });
});

describe("PEQ band frequency — raw = hertz, 16-bit big-endian", () => {
  // Hz, raw, the capture that produced the pair.
  const points: readonly (readonly [number, number, string])[] = [
    [20, 0x0014, "2026-09-03_24 (documented minimum)"],
    [1000, 0x03e8, "2026-09-03_15 (read from the connect image)"],
    [1231, 0x04cf, "2026-09-03_25 (the step probe)"],
    [2000, 0x07d0, "2026-09-03_19"],
    [20000, 0x4e20, "2026-09-03_23 (documented maximum)"],
  ];

  it.each(points)("%d Hz is raw %d — %s", (hz, raw) => {
    expect(physicalToRaw(PEQ_FREQUENCY, hz)).toBe(raw);
    expect(rawToPhysical(PEQ_FREQUENCY, raw)).toBeCloseTo(hz, 10);
  });

  it("covers exactly the manual's range and steps 1 Hz inside it", () => {
    expect(physicalRange(PEQ_FREQUENCY)).toEqual({ min: 20, max: 20000 });
    // The step is the point of the 1231 capture: the first three accepted values were all multiples
    // of 1000, which fits a step of 1, 10, 100 or 1000 equally well. 1231 is in no third-octave or
    // sixth-octave ladder, and the tool kept it — so there is no table under this parameter.
    expect(PEQ_FREQUENCY.step).toBe(1);
    expect(isQuantized(PEQ_FREQUENCY, 1231)).toBe(true);
  });

  it("refuses beyond either documented end rather than clamping", () => {
    expect(() => physicalToRaw(PEQ_FREQUENCY, 19)).toThrow(/outside/);
    expect(() => physicalToRaw(PEQ_FREQUENCY, 20001)).toThrow(/outside/);
  });
});

describe("PEQ band Q — raw = 10·Q − 3", () => {
  const points: readonly (readonly [number, number, string])[] = [
    [0.3, 0, "2026-09-03_22 (documented minimum)"],
    [1, 7, "2026-09-03_15 (read), 2026-09-03_19 (write)"],
    [20, 197, "2026-09-03_21 (documented maximum)"],
  ];

  it.each(points)("Q %d is raw %d — %s", (q, raw) => {
    expect(physicalToRaw(PEQ_Q, q)).toBe(raw);
    expect(rawToPhysical(PEQ_Q, raw)).toBeCloseTo(q, 10);
  });

  it("is a uniform 0.1 ladder, not a table that coarsens at the top", () => {
    // This was the open question. A Q control stepping 0.1 near 1 and 1.0 near 20 is the common
    // design and would have made this a table. The maximum decides it: a uniform
    // ladder predicts 197 there, and 197 is what the tool sent.
    expect(physicalRange(PEQ_Q)).toEqual({ min: 0.3, max: 20 });
    expect(PEQ_Q.rawMax).toBe(197);
    expect(PEQ_Q.step).toBe(0.1);
  });
});

describe("PEQ band gain shares the GEQ law", () => {
  it("is the same object, not a copy", () => {
    // One command carries both, with the value in the same payload byte. Copying the constants
    // would let the two drift apart while the device keeps treating them as one.
    expect(PEQ_BAND_GAIN).toBe(GEQ_BAND_GAIN);
  });

  it("settles A4: the range is ±12 dB, not ±15", () => {
    // Two lines of evidence, both from 2026-09-03_20 on a *shelving* band — the exact case the
    // prose claims ±15 for. The tool snapped a typed -15 to -12, and raw 0 is the floor of the
    // encoding, so -15 dB would need raw -6.
    expect(physicalToRaw(PEQ_BAND_GAIN, 6)).toBe(0x24);
    expect(physicalToRaw(PEQ_BAND_GAIN, -12)).toBe(0);
    expect(() => physicalToRaw(PEQ_BAND_GAIN, -15)).toThrow(/outside/);
  });
});

describe("input gain — the same law AND the same range as the output gain", () => {
  it("encodes the measured points", () => {
    expect(physicalToRaw(INPUT_GAIN, 6)).toBe(460); // 2026-09-03_17
    expect(physicalToRaw(INPUT_GAIN, -40)).toBe(0); // 2026-09-13_44, both stops dragged
    expect(physicalToRaw(INPUT_GAIN, 15)).toBe(550); // 2026-09-13_45
  });

  it("shares factor, offset and range with the output", () => {
    // This block asserted a *narrower* input range until 2026-09-13 — `-15 … +15 dB` from the
    // manual's menu tree, with -40 dB refused on an input and accepted on an output. Dragging input
    // A's fader to both stops refuted it: the same menu tree was already wrong about the output gain
    // (A1) and it is wrong the same way about the input gain. One law, one domain, eight channels.
    expect(INPUT_GAIN.factor).toBe(OUTPUT_GAIN.factor);
    expect(INPUT_GAIN.offset).toBe(OUTPUT_GAIN.offset);
    expect(physicalRange(INPUT_GAIN)).toEqual(physicalRange(OUTPUT_GAIN));
    expect(physicalRange(INPUT_GAIN)).toEqual({ min: -40, max: 15 });
    // The stops are still stops: one count past either end is refused on both kinds of channel.
    expect(() => physicalToRaw(INPUT_GAIN, -40.1)).toThrow(/outside/);
    expect(() => physicalToRaw(INPUT_GAIN, 15.1)).toThrow(/outside/);
    expect(physicalToRaw(OUTPUT_GAIN, -40)).toBe(0);
  });
});

describe("delay — the one parameter that is not a single law", () => {
  // ms, coarse, fine, the capture that produced the triple.
  const points: readonly (readonly [number, number, number, string])[] = [
    [10, 10, 0, "2026-09-03_26"],
    [10.4992, 10, 24, "2026-09-03_27 (typed 10.5, displayed 10.499)"],
    [598.9984, 598, 48, "2026-09-03_28 (typed 600, displayed 598.998)"],
  ];

  it.each(points)("%d ms is coarse %d, fine %d — %s", (ms, coarse, fine) => {
    expect(delayToRaw(ms)).toEqual({ coarse, fine });
    expect(rawToDelayMs(coarse, fine)).toBeCloseTo(ms, 9);
  });

  it("reconciles all three of the manual's competing maxima instead of picking one", () => {
    // A2. The wire holds one state — coarse 598, fine 48 — and the three published numbers are that
    // state computed three ways. `600` is the rounded catalogue figure; the other two differ only in
    // which fine constant is used, and the tool's display proves which constant *it* uses.
    expect(delayToRaw(delayMaxMs())).toEqual({ coarse: DELAY_COARSE.rawMax, fine: DELAY_FINE_MAX });
    expect(delayMaxMs(DELAY_FINE_MS)).toBeCloseTo(598.9984, 9);
    expect(delayMaxMs(DELAY_FINE_MS_CONTESTED)).toBeCloseTo(599, 9);
    expect(DELAY_FINE_MAX * DELAY_FINE_MS_CONTESTED).toBeCloseTo(1, 12);
  });

  it("refuses beyond the maximum rather than clamping", () => {
    expect(() => delayToRaw(600)).toThrow(/outside/);
    expect(() => delayToRaw(-1)).toThrow(/outside/);
  });
});
