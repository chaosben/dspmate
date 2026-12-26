/**
 * The DSP 206 scalings against the points measured on the device (parameters.md): the tool displayed
 * the value while the cited frame carried the raw count. Each table is the capture list, so a changed
 * constant fails against evidence. The captures are not part of this repository.
 */

import { describe, expect, it } from "vitest";
import { physicalRange, physicalToRaw, rawToPhysical, rawToTableValue, type AffineScaling } from "../scaling.ts";
import {
  ATTACK,
  COMPRESSOR_RATIO,
  COMPRESSOR_RATIO_LABELS,
  CROSSPOINT_RAW_MAX,
  DELAY,
  DYNAMICS_THRESHOLD,
  EQ_GAIN,
  FILTER_SLOPES,
  GATE_THRESHOLD,
  HOLD,
  KNEE,
  PEQ_Q_INDEX_MAX,
  PEQ_Q_VALUES,
  displayedHz,
  PEQ_TYPES,
  RELEASE,
  THIRD_OCTAVE_HZ,
  frequencyHz,
  frequencyIndex,
  gainDb,
  gainRaw,
} from "./scaling.ts";

type Point = readonly [raw: number, physical: number, source: string];

function affine(name: string, scaling: AffineScaling, points: readonly Point[], range: { min: number; max: number }): void {
  describe(name, () => {
    for (const [raw, physical, source] of points) {
      it(`raw ${raw} ↔ ${physical} ${scaling.unit} — ${source}`, () => {
        expect(rawToPhysical(scaling, raw)).toBeCloseTo(physical, 9);
        expect(physicalToRaw(scaling, physical)).toBe(raw);
      });
    }
    it(`spans ${range.min}…${range.max} ${scaling.unit}, the control's stops`, () => {
      expect(physicalRange(scaling)).toEqual(range);
    });
    it("refuses a value beyond the stops instead of clamping it", () => {
      expect(() => physicalToRaw(scaling, range.max + scaling.step)).toThrow(/outside/);
      expect(() => physicalToRaw(scaling, range.min - scaling.step)).toThrow(/outside/);
    });
  });
}

describe("gain — raw 0…80 in 0.5 dB, 80…400 in 0.1 dB", () => {
  const POINTS: readonly Point[] = [
    [0, -60, "2026-09-28_10, line 106 (Out1)"],
    [1, -59.5, "2026-09-28_11, line 110 (Out1)"],
    [79, -20.5, "2026-09-28_44, line 108 (Out2)"],
    [80, -20, "2026-09-28_43, line 936 (Out2, end of the walk)"],
    [280, 0, "2026-09-28_03 image (every fader +0.0dB)"],
    [281, 0.1, "2026-09-28_08, line 106 (Out1)"],
    [400, 12, "2026-09-28_09, line 108 (Out1)"],
  ];
  for (const [raw, dB, source] of POINTS) {
    it(`raw ${raw} ↔ ${dB} dB — ${source}`, () => {
      expect(gainDb(raw)).toBeCloseTo(dB, 9);
      expect(gainRaw(dB)).toBe(raw);
    });
  }
  it("is continuous at the knee: both segments give raw 80 = -20.0 dB", () => {
    expect(gainRaw(-20)).toBe(80);
    expect(gainRaw(-20.5)).toBe(79);
    expect(gainRaw(-19.9)).toBe(81);
  });
  it("refuses raw 401 and +12.1 dB", () => {
    expect(() => gainDb(401)).toThrow(/outside/);
    expect(() => gainRaw(12.1)).toThrow(/outside/);
  });
  it("is the crosspoint level's law too, stopped at +0.0dB = raw 280", () => {
    // 2026-09-28_58 walked 279 → 52 (line 726) and _59 51 → 0 (line 246) on Out4 ← InA.
    expect(gainDb(52, CROSSPOINT_RAW_MAX)).toBeCloseTo(-34, 9);
    expect(gainDb(0, CROSSPOINT_RAW_MAX)).toBe(-60);
    expect(gainRaw(0, CROSSPOINT_RAW_MAX)).toBe(280);
    expect(() => gainRaw(0.1, CROSSPOINT_RAW_MAX)).toThrow(/stop/);
  });
});

describe("delay — samples at 96 kHz", () => {
  const POINTS: readonly Point[] = [
    [0, 0, "2026-09-28_71, line 107 (Out3)"],
    [1, 1 / 96, "2026-09-28_70, line 108 (Out3, displayed 0.010ms)"],
    [65280, 680, "2026-09-28_72, line 110 (Out3)"],
  ];
  for (const [raw, ms, source] of POINTS) {
    it(`raw ${raw} ↔ ${ms.toFixed(4)} ms — ${source}`, () => {
      expect(rawToPhysical(DELAY, raw)).toBeCloseTo(ms, 9);
      expect(physicalToRaw(DELAY, ms)).toBe(raw);
    });
  }
  it("ends at the manual's 680 ms", () => expect(physicalRange(DELAY)).toEqual({ min: 0, max: 680 }));
});

describe("frequency ladder — f = 1000 · 2^((index − 170) / 30)", () => {
  // index, the tool's display, capture (Out1 HPF unless noted)
  const POINTS: readonly [number, string, number, string][] = [
    [0, "19.7Hz", 19.7, "2026-09-29_20, line 106"],
    [1, "20.1Hz", 20.1, "2026-09-29_15, line 106"],
    [100, "198.4Hz", 198.4, "2026-09-29_17, line 428"],
    [200, "2.00KHz", 2000, "2026-09-29_18, line 432"],
    [299, "19.70KHz", 19700, "2026-09-29_16, line 106 (LPF)"],
    [300, "20.16KHz", 20160, "2026-09-29_19, line 434"],
  ];
  for (const [index, label, hz, source] of POINTS) {
    it(`index ${index} = ${label} — ${source}`, () => {
      // The display rounds to its shown digits; the law has to land inside that rounding.
      const shown = label.match(/\.(\d+)/)?.[1]?.length ?? 0;
      const scale = label.includes("K") ? 1000 : 1;
      expect(Math.abs(frequencyHz(index) - hz)).toBeLessThanOrEqual((0.5 * scale) / 10 ** shown);
      expect(frequencyIndex(hz)).toBe(index);
    });
  }
  it("refuses an index beyond 300 and a frequency below the ladder", () => {
    expect(() => frequencyHz(301)).toThrow(/outside/);
    expect(() => frequencyIndex(19)).toThrow(/outside/);
  });
  it("is not the rival 19.7 · 2^(i/30): it misses the display at 1, 100, 299 and 300 (not at 200)", () => {
    const rival = (index: number): number => 19.7 * 2 ** (index / 30);
    expect(rival(1)).toBeGreaterThan(20.15); // shows 20.2Hz, the tool showed 20.1Hz
    expect(rival(100)).toBeGreaterThan(198.45); // 198.6Hz against 198.4Hz
    expect(rival(299)).toBeGreaterThan(19705); // 19.71KHz against 19.70KHz
    expect(rival(300)).toBeGreaterThan(20165); // 20.17KHz against 20.16KHz
    expect(Math.round(rival(200) / 10) / 100).toBe(2); // 2.00KHz — this point cannot tell the two apart
  });
  it("is not counted from 20160 Hz at the top either: that misses the display at 222 and 285", () => {
    const rival = (index: number): number => 20160 * 2 ** ((index - 300) / 30);
    expect(rival(222)).toBeGreaterThan(3325); // 3.33KHz against 3.32KHz
    expect(rival(285)).toBeGreaterThan(14255); // 14.26KHz against 14.25KHz
  });
});

affine("GEQ band gain (InA 20 Hz)", EQ_GAIN, [
  [0, -12, "2026-10-01_203, line 108"],
  [121, 0.1, "2026-10-01_201, line 106"],
  [240, 12, "2026-10-01_202, line 106"],
], { min: -12, max: 12 });

describe("PEQ band gain shares the GEQ's law (Out1 band 1)", () => {
  const POINTS: readonly Point[] = [
    [0, -12, "2026-10-01_145, line 108"],
    [121, 0.1, "2026-10-01_143, line 106"],
    [240, 12, "2026-10-01_144, line 106"],
  ];
  for (const [raw, dB, source] of POINTS) {
    it(`raw ${raw} ↔ ${dB} dB — ${source}`, () => expect(physicalToRaw(EQ_GAIN, dB)).toBe(raw));
  }
});

describe("PEQ Q", () => {
  it("is the tool's table, read off its band lists (2026-12-25_04, _05; single rows 2026-10-01_149…_157, _172…_175)", () => {
    expect(PEQ_Q_INDEX_MAX).toBe(100);
    const single = [[0, 0.4], [10, 0.71], [25, 1.7], [35, 3], [36, 3.2], [40, 4], [55, 9.5], [70, 23], [85, 54], [90, 72], [95, 96], [99, 121], [100, 128]] as const;
    for (const [raw, q] of single) expect(PEQ_Q_VALUES[raw]).toBe(q);
  });
  it("rises with every row, so that each value finds its own way back", () => {
    PEQ_Q_VALUES.forEach((q, raw) => expect(q).toBeGreaterThan(PEQ_Q_VALUES[raw - 1] ?? 0));
  });
});

describe("the frequency as the tool displays it", () => {
  it("matches the band lists and filter fields (2026-12-25_03, _04)", () => {
    const shown = [[0, 19.7], [31, 40.3], [63, 84.4], [70, 99.2], [71, 101.5], [78, 119.4], [95, 176.8], [101, 203.1], [110, 250], [127, 370.3], [140, 500], [158, 757.9],
      [170, 1000], [190, 1590], [200, 2000], [222, 3320], [240, 5040], [253, 6810], [260, 8000], [270, 10080], [285, 14250], [300, 20160]] as const;
    expect(shown.map(([index]) => [index, displayedHz(index)])).toEqual(shown);
  });
  it("tells every index from its neighbours", () => {
    expect(new Set(Array.from({ length: 301 }, (_, index) => displayedHz(index))).size).toBe(301);
  });
});

affine("gate threshold (InA)", GATE_THRESHOLD, [
  [1, -89.5, "2026-10-01_60, line 106"],
  [80, -50, "2026-10-01_62, line 344 (end of the walk)"],
  [180, 0, "2026-10-01_61, line 106"],
], { min: -90, max: 0 });

affine("compressor threshold (Out1)", DYNAMICS_THRESHOLD, [
  [0, -90, "2026-10-01_22, line 106"],
  [100, -40, "2026-10-01_23, line 342 (end of the walk)"],
  [219, 19.5, "2026-10-01_21, line 106"],
], { min: -90, max: 20 });

describe("limiter threshold shares the compressor's law (Out3)", () => {
  const POINTS: readonly Point[] = [
    [0, -90, "2026-09-29_153, line 107"],
    [120, -30, "2026-09-29_158, line 435 (end of the walk)"],
    [219, 19.5, "2026-09-29_152, line 107"],
  ];
  for (const [raw, dB, source] of POINTS) {
    it(`raw ${raw} ↔ ${dB} dB — ${source}`, () => expect(physicalToRaw(DYNAMICS_THRESHOLD, dB)).toBe(raw));
  }
});

affine("attack (gate InA)", ATTACK, [
  [0, 1, "2026-10-01_65, line 108"],
  [1, 2, "2026-10-01_63, line 106"],
  [998, 999, "2026-10-01_64, line 108"],
], { min: 1, max: 999 });

describe("attack — the same law on compressor (Out2) and limiter (Out1)", () => {
  const POINTS: readonly Point[] = [
    [0, 1, "compressor 2026-10-01_25, line 109"],
    [48, 49, "compressor 2026-10-01_24, line 106"],
    [998, 999, "compressor 2026-10-01_26, line 108"],
    [0, 1, "limiter 2026-10-01_04, line 108"],
    [48, 49, "limiter 2026-10-01_03, line 106"],
    [998, 999, "limiter 2026-10-01_05, line 106"],
  ];
  for (const [raw, ms, source] of POINTS) it(`raw ${raw} ↔ ${ms} ms — ${source}`, () => expect(physicalToRaw(ATTACK, ms)).toBe(raw));
});

affine("gate hold (InB)", HOLD, [
  [9, 10, "2026-10-01_68, line 106"],
  [98, 99, "2026-10-01_67, line 106"],
  [998, 999, "2026-10-01_69, line 108"],
], { min: 10, max: 999 });

affine("release (gate InB)", RELEASE, [
  [9, 10, "2026-10-01_72, line 108"],
  [98, 99, "2026-10-01_70, line 108"],
  [2999, 3000, "2026-10-01_71, line 108"],
], { min: 10, max: 3000 });

describe("release — the same law on compressor (Out3) and limiter (Out2)", () => {
  const POINTS: readonly Point[] = [
    [9, 10, "compressor 2026-10-01_28, line 108"],
    [498, 499, "compressor 2026-10-01_27, line 106"],
    [2999, 3000, "compressor 2026-10-01_29, line 108"],
    [9, 10, "limiter 2026-10-01_07, line 106"],
    [498, 499, "limiter 2026-10-01_06, line 106"],
    [2999, 3000, "limiter 2026-10-01_08, line 106"],
  ];
  for (const [raw, ms, source] of POINTS) it(`raw ${raw} ↔ ${ms} ms — ${source}`, () => expect(physicalToRaw(RELEASE, ms)).toBe(raw));
});

affine("compressor knee (Out5)", KNEE, [
  [0, 0, "2026-10-01_49 (stop, nothing sent below 0)"],
  [1, 1, "2026-10-01_50, line 106"],
  [11, 11, "2026-10-01_52, line 106"],
  [12, 12, "2026-10-01_51, line 138"],
], { min: 0, max: 12 });

describe("compressor ratio — a 16-row table read off the display (Out4, 2026-10-01_30…_48)", () => {
  it("has sixteen rows, 1:1.0 … Limit, in the tool's spelling", () => {
    expect(COMPRESSOR_RATIO.values).toHaveLength(16);
    expect(COMPRESSOR_RATIO_LABELS).toHaveLength(16);
    expect(COMPRESSOR_RATIO_LABELS[0]).toBe("1:1.0");
    expect(COMPRESSOR_RATIO_LABELS[15]).toBe("Limit");
  });
  it("reaches raw 15 at the upper stop (2026-10-01_31, line 144) and holds ∞ there", () => {
    expect(rawToTableValue(COMPRESSOR_RATIO, 15)).toBe(Number.POSITIVE_INFINITY);
    expect(rawToTableValue(COMPRESSOR_RATIO, 5)).toBe(2);
    expect(rawToTableValue(COMPRESSOR_RATIO, 14)).toBe(20);
    expect(rawToTableValue(COMPRESSOR_RATIO, 16)).toBeUndefined();
  });
});

describe("enumerations in the tool's order", () => {
  it("20 HP/LP slopes, type 01 = BW -6 … 14 = LK -48 (2026-09-29_29, _30)", () => {
    expect(FILTER_SLOPES).toHaveLength(20);
    expect(FILTER_SLOPES[0]).toBe("BW -6");
    expect(FILTER_SLOPES[19]).toBe("LK -48");
  });
  it("9 PEQ types, 00 = Peak … 08 = Allpass2 (2026-10-01_157, _159…_165)", () => {
    expect(PEQ_TYPES).toHaveLength(9);
    expect(PEQ_TYPES[0]).toBe("Peak");
    expect(PEQ_TYPES[8]).toBe("Allpass2");
  });
  it("31 third-octave centres: index 8 = 125 Hz (GEQ, 2026-10-01_204), 17 = 1 kHz (test tone, _243), 30 = 20 kHz (_244)", () => {
    expect(THIRD_OCTAVE_HZ).toHaveLength(31);
    expect(THIRD_OCTAVE_HZ[8]).toBe(125);
    expect(THIRD_OCTAVE_HZ[17]).toBe(1000);
    expect(THIRD_OCTAVE_HZ[30]).toBe(20000);
  });
});
