/**
 * Golden tests for the dynamics, crossover, gate, AGC and bypass parameters bound on 2026-09-06 and
 * 2026-09-08.
 *
 * Every expected byte sequence below is one the original tool actually sent, cited by capture and
 * line, and every law is checked at the points that were measured — not at points the law itself
 * produces.
 */

import { describe, expect, it } from "vitest";
import { formatHex } from "../hex.ts";
import {
  AGC_GROUP,
  CHANNEL_INPUT_A,
  CHANNEL_INPUT_B,
  CHANNEL_OUTPUT_BASE,
  CROSSOVER_FILTER,
  CROSSOVER_TYPE,
  FEEDBACK_CLEAR_SCOPE,
  FEEDBACK_LIFT_AFTER_MAX,
  FEEDBACK_TYPE,
  OUTPUT_SOURCE,
  POLARITY,
  SUB_FBK_SELECTOR,
  SUB_HARMONICS_FILTER,
  SUB_HARMONICS_SUBPARAM,
  encodeClearFeedbackNotches,
  encodeSetAgc,
  encodeSetCompressor,
  encodeSetCompressorMakeup,
  encodeSetCrossover,
  encodeSetCrossoverCellQ,
  encodeSetEqBypass,
  encodeSetFeedbackEliminator,
  encodeSetFeedbackSensitivity,
  encodeSetGain,
  encodeSetLimiter,
  encodeSetMute,
  encodeSetGeqBand,
  encodeSetPeqBand,
  encodeSetEqMode,
  EQ_MODE,
  encodeSetOutputSource,
  encodeSetNoiseGate,
  encodeSetSubFbkSelector,
  encodeSetSubHarmonics,
  type FeedbackType,
} from "./commands.ts";
import { locateAddress } from "./memory-map.ts";
import {
  COMP_ATTACK,
  COMP_KNEE,
  COMP_MAKEUP,
  COMP_RATIO,
  COMP_RELEASE,
  COMP_THRESHOLD,
  AGC_CMP_RATIO,
  AGC_CMP_THRESHOLD,
  AGC_CMP_TIME,
  AGC_EXP_RATIO_LABELS,
  AGC_EXP_THRESHOLD,
  AGC_EXP_TIME,
  AGC_HOLD_THRESHOLD,
  AGC_THRESHOLD_CHAIN,
  CROSSOVER_FREQUENCY,
  CROSSOVER_Q,
  FEEDBACK_LIFT_AFTER,
  FEEDBACK_SENSITIVITY,
  LIMITER_AMP,
  LIMITER_ATTACK,
  LIMITER_RELEASE,
  NOISE_GATE_ATTACK,
  NOISE_GATE_RELEASE,
  NOISE_GATE_THRESHOLD,
  SUB_HARMONICS_MIX,
  physicalToRaw,
  rawToPhysical,
  rawToTableValue,
  tableValueToRaw,
} from "./scaling.ts";

const OUTPUT_1 = 0x02;
const OUTPUT_2 = 0x03;
const OUTPUT_3 = 0x04;

describe("polarity travels in the gain frame — H12, settled 2026-09-06", () => {
  it("output 1 to Invert at an unchanged 0.0 dB — 2026-09-06_03, line 841", () => {
    expect(formatHex(encodeSetGain(OUTPUT_1, 0, POLARITY.invert))).toBe(
      "f0 12 00 01 02 00 00 00 00 01 01 90 f7",
    );
  });

  it("the same gain with Normal polarity leaves byte 6 at zero — 2026-09-03_10, line 1127", () => {
    expect(formatHex(encodeSetGain(OUTPUT_1, -6))).toBe("f0 12 00 01 02 00 00 00 00 01 00 54 f7");
  });
});

describe("compressor — five parameters in one 0x1c frame", () => {
  it("output 1, the state left at the end of the session — 2026-09-06_16", () => {
    expect(
      formatHex(
        encodeSetCompressor(OUTPUT_1, {
          thresholdDbu: 16,
          ratio: 8,
          kneePercent: 100,
          releaseS: 0.1,
          attackMs: 200,
        }),
      ),
    ).toBe("f0 12 00 1c 02 00 00 96 07 64 00 1d f7");
  });

  it("the first frame ever seen from this command — 2026-09-06_04", () => {
    expect(
      formatHex(
        encodeSetCompressor(OUTPUT_1, {
          thresholdDbu: 16,
          ratio: 1,
          kneePercent: 0,
          releaseS: 0.5,
          attackMs: 50,
        }),
      ),
    ).toBe("f0 12 00 1c 02 00 00 96 00 00 04 13 f7");
  });

  it("threshold: the three measured points, both ends and the step", () => {
    expect(physicalToRaw(COMP_THRESHOLD, -10)).toBe(20); // 2026-09-06_05, software minimum
    expect(physicalToRaw(COMP_THRESHOLD, -9.8)).toBe(21); // 2026-09-06_06, the quantization probe
    expect(physicalToRaw(COMP_THRESHOLD, 16)).toBe(150); // 2026-09-06_14, slider maximum
  });

  it("threshold refuses the manual's +20.0 dBu rather than extrapolating", () => {
    // The manual prints +20.0dBu; the software stops at +16.0 and the device was never asked.
    // Extrapolating the law would produce raw 170 and a frame nobody has observed.
    expect(() => physicalToRaw(COMP_THRESHOLD, 20)).toThrow(/outside/);
  });

  it("ratio: raw + 1, with the midpoint that refutes a ladder — 2026-09-06_07, _08", () => {
    expect(rawToPhysical(COMP_RATIO, 0)).toBe(1);
    expect(rawToPhysical(COMP_RATIO, 7)).toBe(8);
    expect(rawToPhysical(COMP_RATIO, 31)).toBe(32);
  });

  it("knee: raw = per cent — 2026-09-06_15", () => {
    expect(physicalToRaw(COMP_KNEE, 0)).toBe(0);
    expect(physicalToRaw(COMP_KNEE, 100)).toBe(100);
  });

  it("release: s = (raw + 1) / 10, four measured points — 2026-09-06_13, _16", () => {
    expect(rawToPhysical(COMP_RELEASE, 0)).toBeCloseTo(0.1, 10);
    expect(rawToPhysical(COMP_RELEASE, 2)).toBeCloseTo(0.3, 10);
    expect(rawToPhysical(COMP_RELEASE, 4)).toBeCloseTo(0.5, 10);
    expect(rawToPhysical(COMP_RELEASE, 29)).toBeCloseTo(3.0, 10);
  });

  it("attack is a table of 30 rows, not a formula — 2026-09-06_12", () => {
    expect(COMP_ATTACK.values).toHaveLength(30);
    // The three rows measured independently of the enumeration walk.
    expect(rawToTableValue(COMP_ATTACK, 0)).toBe(5); // 2026-09-06_10
    expect(rawToTableValue(COMP_ATTACK, 19)).toBe(50); // 2026-09-06_09, starting value
    expect(rawToTableValue(COMP_ATTACK, 29)).toBe(200); // 2026-09-06_09
    // The ladder is not uniform in either sense, which is why it is a table at all.
    expect(rawToTableValue(COMP_ATTACK, 15)).toBe(20);
    expect(rawToTableValue(COMP_ATTACK, 16)).toBe(25);
    expect(tableValueToRaw(COMP_ATTACK, 120)).toBe(25);
    expect(() => tableValueToRaw(COMP_ATTACK, 21)).toThrow(/not a value this device takes/);
  });

  it("makeup: raw = 2·dB, a control the manual never mentions — 2026-09-06_22", () => {
    expect(formatHex(encodeSetCompressorMakeup(OUTPUT_1, 15))).toBe(
      "f0 12 00 06 02 00 00 00 00 00 00 1e f7",
    );
    expect(physicalToRaw(COMP_MAKEUP, 0)).toBe(0);
    expect(physicalToRaw(COMP_MAKEUP, 7)).toBe(14);
    expect(physicalToRaw(COMP_MAKEUP, 15)).toBe(30);
  });
});

describe("limiter — three parameters in one 0x07 frame", () => {
  it("output 1 at the end of the session — 2026-09-06_21", () => {
    expect(formatHex(encodeSetLimiter(OUTPUT_1, { attackMs: 50, releaseS: 2, amplitudeDb: -14 }))).toBe(
      "f0 12 00 07 02 00 00 00 00 31 63 00 f7",
    );
  });

  it("the first frame ever seen from this command — 2026-09-06_17", () => {
    expect(formatHex(encodeSetLimiter(OUTPUT_1, { attackMs: 20, releaseS: 0.1, amplitudeDb: 16 }))).toBe(
      "f0 12 00 07 02 00 00 00 00 13 04 96 f7",
    );
  });

  it("amplitude shares the compressor threshold's law but not its range — 2026-09-06_17", () => {
    expect(physicalToRaw(LIMITER_AMP, -14)).toBe(0);
    expect(physicalToRaw(LIMITER_AMP, 16)).toBe(150);
    expect(LIMITER_AMP.factor).toBe(COMP_THRESHOLD.factor);
    expect(LIMITER_AMP.offset).toBe(COMP_THRESHOLD.offset);
    expect(LIMITER_AMP.rawMin).not.toBe(COMP_THRESHOLD.rawMin);
  });

  it("attack: ms = raw + 1, and it is NOT the compressor ladder — 2026-09-06_18, _19, _20", () => {
    expect(physicalToRaw(LIMITER_ATTACK, 1)).toBe(0);
    expect(physicalToRaw(LIMITER_ATTACK, 50)).toBe(49);
    expect(physicalToRaw(LIMITER_ATTACK, 100)).toBe(99);
    // The refuted prediction, kept as a test: the compressor's table has no row 99.
    expect(rawToTableValue(COMP_ATTACK, 99)).toBeUndefined();
  });

  it("release: s = (raw + 1) / 50 — 2026-09-06_21", () => {
    expect(rawToPhysical(LIMITER_RELEASE, 0)).toBeCloseTo(0.02, 10);
    expect(rawToPhysical(LIMITER_RELEASE, 49)).toBeCloseTo(1.0, 10);
    expect(rawToPhysical(LIMITER_RELEASE, 99)).toBeCloseTo(2.0, 10);
  });
});

describe("compressor and limiter on outputs 2…6 — 2026-09-27_17…_26, read back in _32", () => {
  // One threshold step per output; channel byte = CHANNEL_OUTPUT_BASE + (output - 1).
  const comp = [
    [2, "2026-09-27_17, line 406"],
    [3, "2026-09-27_18, line 407"],
    [4, "2026-09-27_19, line 405"],
    [5, "2026-09-27_20, line 407"],
    [6, "2026-09-27_21, line 408"],
  ] as const;
  const lim = [
    [2, "2026-09-27_26, line 406"],
    [3, "2026-09-27_25, line 404"],
    [4, "2026-09-27_24, line 406"],
    [5, "2026-09-27_23, line 406"],
    [6, "2026-09-27_22, line 407"],
  ] as const;

  for (const [output, source] of comp) {
    const ch = (CHANNEL_OUTPUT_BASE + output - 1).toString(16).padStart(2, "0");
    it(`output ${output} compressor threshold 15 dBu — ${source}`, () => {
      expect(
        formatHex(
          encodeSetCompressor(CHANNEL_OUTPUT_BASE + output - 1, {
            thresholdDbu: 15,
            ratio: 1,
            kneePercent: 0,
            releaseS: 0.5,
            attackMs: 50,
          }),
        ),
      ).toBe(`f0 12 00 1c ${ch} 00 00 91 00 00 04 13 f7`);
    });
  }

  for (const [output, source] of lim) {
    const ch = (CHANNEL_OUTPUT_BASE + output - 1).toString(16).padStart(2, "0");
    it(`output ${output} limiter amplitude 15 dB — ${source}`, () => {
      expect(
        formatHex(
          encodeSetLimiter(CHANNEL_OUTPUT_BASE + output - 1, { attackMs: 20, releaseS: 0.1, amplitudeDb: 15 }),
        ),
      ).toBe(`f0 12 00 07 ${ch} 00 00 00 00 13 04 91 f7`);
    });
  }

  it("both read addresses are verified on every output — closing connect 2026-09-27_32", () => {
    for (let k = 0; k < 6; k++) {
      const base = 0x0110 + 0x38 * k;
      expect(locateAddress(base + 0x04)?.field).toMatchObject({ label: "limiter amplitude", evidence: "verified" });
      expect(locateAddress(base + 0x09)?.field).toMatchObject({ label: "compressor threshold", evidence: "verified" });
    }
    // Sent unchanged in those frames, so never moved in a read-back: still stride-inferred.
    expect(locateAddress(0x0148 + 0x12)?.field?.evidence).toBe("probable");
  });
});

describe("crossover — one field in two roles", () => {
  it("output 1 HPF, Buttw -12 at 1000 Hz with cell 2 left at 20 Hz — 2026-09-06_27", () => {
    expect(
      formatHex(
        encodeSetCrossover(OUTPUT_1, {
          filter: CROSSOVER_FILTER.highPass,
          type: CROSSOVER_TYPE.butterworth12,
          frequency1Hz: 1000,
          q1: 0.4,
          frequency2Hz: 20,
        }),
      ),
    ).toBe("f0 12 00 04 02 00 03 e8 02 07 00 14 f7");
  });

  it("the same frame with the custom type it was changed away from — 2026-09-06_26", () => {
    expect(
      formatHex(
        encodeSetCrossover(OUTPUT_1, {
          filter: CROSSOVER_FILTER.highPass,
          type: CROSSOVER_TYPE.custom24,
          frequency1Hz: 1000,
          q1: 0.4,
          frequency2Hz: 20,
        }),
      ),
    ).toBe("f0 12 00 04 02 00 03 e8 0b 07 00 14 f7");
  });

  // Payload byte 1 held 0x00 in all thirteen frames captured before 2026-09-08 and was documented as
  // unknown. Writing the *low*-pass filter of the same channel is what named it.
  it("output 1 LPF at Buttw -12 — payload byte 1 is the HPF/LPF selector — 2026-09-08_06", () => {
    expect(
      formatHex(
        encodeSetCrossover(OUTPUT_1, {
          filter: CROSSOVER_FILTER.lowPass,
          type: CROSSOVER_TYPE.butterworth12,
          frequency1Hz: 20000,
          q1: 0.4,
          frequency2Hz: 20000,
        }),
      ),
    ).toBe("f0 12 00 04 02 01 4e 20 02 07 4e 20 f7");
  });

  it("output 3 HPF at Buttw -12 — the channel moves, the 0x19 beside it does not — 2026-09-08_07", () => {
    expect(
      formatHex(
        encodeSetCrossover(OUTPUT_3, {
          filter: CROSSOVER_FILTER.highPass,
          type: CROSSOVER_TYPE.butterworth12,
          frequency1Hz: 20,
          q1: 0.4,
          frequency2Hz: 20,
        }),
      ),
    ).toBe("f0 12 00 04 04 00 00 14 02 07 00 14 f7");
  });

  it("twelve filter types, indices 0…11, in the tool's list order — 2026-09-06_25", () => {
    expect(Object.values(CROSSOVER_TYPE)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
  });

  it("frequency is raw hertz, 16-bit big-endian — 2026-09-06_26", () => {
    expect(physicalToRaw(CROSSOVER_FREQUENCY, 20)).toBe(20);
    expect(physicalToRaw(CROSSOVER_FREQUENCY, 1000)).toBe(1000);
    expect(physicalToRaw(CROSSOVER_FREQUENCY, 20000)).toBe(20000);
  });
});

describe("crossover Q — two cells, two commands, one law", () => {
  // Q = 0.05·(raw + 1). Both drags were contiguous, so the step is measured rather than assumed.
  it("cell 2 goes out in 0x19, which carries no channel — 2026-09-08_09", () => {
    expect(formatHex(encodeSetCrossoverCellQ(2.95))).toBe("f0 12 00 19 3a 00 00 00 00 00 00 00 f7");
  });

  it("the value the 0x19 held in every capture before 2026-09-08 was Q 0.40, not a channel", () => {
    expect(formatHex(encodeSetCrossoverCellQ(0.4))).toBe("f0 12 00 19 07 00 00 00 00 00 00 00 f7");
  });

  it("cell 1 goes out in the 0x04 beside it — 2026-09-08_10", () => {
    expect(
      formatHex(
        encodeSetCrossover(OUTPUT_1, {
          filter: CROSSOVER_FILTER.highPass,
          type: CROSSOVER_TYPE.custom24,
          frequency1Hz: 20,
          q1: 3.0,
          frequency2Hz: 20,
        }),
      ),
    ).toBe("f0 12 00 04 02 00 00 14 0b 3b 00 14 f7");
  });

  // Derived from the middle of the range and never fitted to the ends — that it reproduces both
  // published ends exactly is the reason the law is `verified` (Manual lines 492-494).
  it("the law reproduces the manual's documented ends 0.05 … 10.00", () => {
    expect(rawToPhysical(CROSSOVER_Q, 0)).toBeCloseTo(0.05, 10);
    expect(rawToPhysical(CROSSOVER_Q, 199)).toBeCloseTo(10.0, 10);
    expect(physicalToRaw(CROSSOVER_Q, 0.4)).toBe(7);
    expect(physicalToRaw(CROSSOVER_Q, 2.95)).toBe(58);
    expect(physicalToRaw(CROSSOVER_Q, 3.0)).toBe(59);
  });
});

describe("the Bw and LR buttons of a Custom filter are macros over the two cell Qs — 2026-09-25", () => {
  // Neither button has a field of its own: each click sends the ordinary 0x19/0x04 pair with only the
  // two Q bytes changed, and the closing connect (2026-09-25_28) read back nothing but +0x10, +0x11
  // and +0x14. The quantized values are the fourth-order Butterworth pair (0.541 / 1.307) and the
  // Linkwitz-Riley pair (0.707 twice).
  const custom24Hpf = (q1: number) =>
    encodeSetCrossover(OUTPUT_1, {
      filter: CROSSOVER_FILTER.highPass,
      type: CROSSOVER_TYPE.custom24,
      frequency1Hz: 20,
      q1,
      frequency2Hz: 20,
    });

  it("Bypass -> Custom -24 leaves both Qs at 0.40 — 2026-09-25_25, lines 998 and 1000", () => {
    expect(formatHex(encodeSetCrossoverCellQ(0.4))).toBe("f0 12 00 19 07 00 00 00 00 00 00 00 f7");
    expect(formatHex(custom24Hpf(0.4))).toBe("f0 12 00 04 02 00 00 14 0b 07 00 14 f7");
  });

  it("Bw writes cell 1 Q 1.30 and cell 2 Q 0.55 — 2026-09-25_26, lines 794 and 796", () => {
    expect(formatHex(encodeSetCrossoverCellQ(0.55))).toBe("f0 12 00 19 0a 00 00 00 00 00 00 00 f7");
    expect(formatHex(custom24Hpf(1.3))).toBe("f0 12 00 04 02 00 00 14 0b 19 00 14 f7");
  });

  it("LR writes both cell Qs 0.70 — 2026-09-25_27, lines 788 and 790", () => {
    expect(formatHex(encodeSetCrossoverCellQ(0.7))).toBe("f0 12 00 19 0d 00 00 00 00 00 00 00 f7");
    expect(formatHex(custom24Hpf(0.7))).toBe("f0 12 00 04 02 00 00 14 0b 0d 00 14 f7");
  });

  it("Bw at Custom -18 writes only cell 2's Q, 1.00 — 2026-09-25_31, lines 715 and 717", () => {
    expect(formatHex(encodeSetCrossoverCellQ(1.0))).toBe("f0 12 00 19 13 00 00 00 00 00 00 00 f7");
    expect(
      formatHex(
        encodeSetCrossover(OUTPUT_1, {
          filter: CROSSOVER_FILTER.highPass,
          type: CROSSOVER_TYPE.custom18,
          frequency1Hz: 20,
          q1: 0.4,
          frequency2Hz: 20,
        }),
      ),
    ).toBe("f0 12 00 04 02 00 00 14 0a 07 00 14 f7");
  });

  it("Bw at Custom -12 writes only cell 1's Q, 0.70, on an LPF — 2026-09-25_34, lines 605 and 607", () => {
    expect(formatHex(encodeSetCrossoverCellQ(0.4))).toBe("f0 12 00 19 07 00 00 00 00 00 00 00 f7");
    expect(
      formatHex(
        encodeSetCrossover(OUTPUT_1, {
          filter: CROSSOVER_FILTER.lowPass,
          type: CROSSOVER_TYPE.custom12,
          frequency1Hz: 20000,
          q1: 0.7,
          frequency2Hz: 20000,
        }),
      ),
    ).toBe("f0 12 00 04 02 01 4e 20 09 0d 4e 20 f7");
  });

  it("the Custom -24 macros are the same on output 2's LPF — 2026-09-25_36 line 694, _37 line 630", () => {
    const custom24Lpf2 = (q1: number) =>
      encodeSetCrossover(OUTPUT_2, {
        filter: CROSSOVER_FILTER.lowPass,
        type: CROSSOVER_TYPE.custom24,
        frequency1Hz: 20000,
        q1,
        frequency2Hz: 20000,
      });
    expect(formatHex(custom24Lpf2(1.3))).toBe("f0 12 00 04 03 01 4e 20 0b 19 4e 20 f7");
    expect(formatHex(custom24Lpf2(0.7))).toBe("f0 12 00 04 03 01 4e 20 0b 0d 4e 20 f7");
  });

  it("the three macro Qs sit on the Q law's grid", () => {
    expect(physicalToRaw(CROSSOVER_Q, 0.55)).toBe(10);
    expect(physicalToRaw(CROSSOVER_Q, 0.7)).toBe(13);
    expect(physicalToRaw(CROSSOVER_Q, 1.0)).toBe(19);
    expect(physicalToRaw(CROSSOVER_Q, 1.3)).toBe(25);
  });
});

describe("EQ Byp — a bitmask over both inputs, written in payload byte 1", () => {
  // Two frames could not tell a boolean from a mask. The third and fourth can: a per-channel
  // boolean cannot produce `02`, and `value << channel` cannot produce `03`.
  it("input A on, B off — 2026-09-06_28", () => {
    expect(formatHex(encodeSetEqBypass(CHANNEL_INPUT_A, 0b01))).toBe(
      "f0 12 00 1d 00 01 00 00 00 00 00 00 f7",
    );
  });

  it("both off — 2026-09-06_29", () => {
    expect(formatHex(encodeSetEqBypass(CHANNEL_INPUT_A, 0b00))).toBe(
      "f0 12 00 1d 00 00 00 00 00 00 00 00 f7",
    );
  });

  it("input B on while A is off — the frame that refutes the boolean — 2026-09-08_03", () => {
    expect(formatHex(encodeSetEqBypass(CHANNEL_INPUT_B, 0b10))).toBe(
      "f0 12 00 1d 01 02 00 00 00 00 00 00 f7",
    );
  });

  it("both on — the frame that refutes `value << channel` — 2026-09-08_04", () => {
    expect(formatHex(encodeSetEqBypass(CHANNEL_INPUT_A, 0b11))).toBe(
      "f0 12 00 1d 00 03 00 00 00 00 00 00 f7",
    );
  });

  // H17: the outputs' `EQ Bypass` checkboxes are bits 2…7 of the same mask.
  it("output 1 on — 2026-09-27_02, line 412", () => {
    expect(formatHex(encodeSetEqBypass(CHANNEL_OUTPUT_BASE, 0b0000_0100))).toBe(
      "f0 12 00 1d 02 04 00 00 00 00 00 00 f7",
    );
  });

  it("output 3 on while output 1 is on — the frame that refutes a channel-local mask — 2026-09-27_03, line 410", () => {
    expect(formatHex(encodeSetEqBypass(CHANNEL_OUTPUT_BASE + 2, 0b0001_0100))).toBe(
      "f0 12 00 1d 04 14 00 00 00 00 00 00 f7",
    );
  });

  it("output 1 off, output 3 stays on — 2026-09-27_04, line 412", () => {
    expect(formatHex(encodeSetEqBypass(CHANNEL_OUTPUT_BASE, 0b0001_0000))).toBe(
      "f0 12 00 1d 02 10 00 00 00 00 00 00 f7",
    );
  });

  it("outputs 2, 4, 5, 6 on in turn — every output bit seen — 2026-09-27_27…_30", () => {
    expect(formatHex(encodeSetEqBypass(CHANNEL_OUTPUT_BASE + 1, 0x08))).toBe("f0 12 00 1d 03 08 00 00 00 00 00 00 f7"); // _27 l.408
    expect(formatHex(encodeSetEqBypass(CHANNEL_OUTPUT_BASE + 3, 0x28))).toBe("f0 12 00 1d 05 28 00 00 00 00 00 00 f7"); // _28 l.410
    expect(formatHex(encodeSetEqBypass(CHANNEL_OUTPUT_BASE + 4, 0x68))).toBe("f0 12 00 1d 06 68 00 00 00 00 00 00 f7"); // _29 l.409
    expect(formatHex(encodeSetEqBypass(CHANNEL_OUTPUT_BASE + 5, 0xe8))).toBe("f0 12 00 1d 07 e8 00 00 00 00 00 00 f7"); // _30 l.410
  });

  it("reads back at 0x0278 and at input +0x46 — 2026-09-27_12", () => {
    expect(locateAddress(0x0278)?.field?.label).toMatch(/2…7 = output 1…6/);
    expect(locateAddress(0x0086)?.field?.label).toBe("PEQ band bypass bitmask, bit n-1 = band n (1 = bypassed)");
  });
});

describe("noise gate — bypass, threshold, release and attack in one frame", () => {
  it("bypass off at the bottom of the threshold scale — 2026-09-08_14", () => {
    expect(
      formatHex(
        encodeSetNoiseGate(CHANNEL_INPUT_A, {
          bypassed: false,
          thresholdDbu: -80,
          releaseRaw: 0,
          attackRaw: 0,
        }),
      ),
    ).toBe("f0 12 00 1e 00 00 00 00 00 00 00 00 f7");
  });

  // The flag was invisible while the threshold sat at −80, because the bypass frame was then
  // byte-identical to the threshold frame. Toggling it at 0 dBu is what separated them.
  it("bypass on with the threshold at the top — 2026-09-08_15", () => {
    expect(
      formatHex(
        encodeSetNoiseGate(CHANNEL_INPUT_A, {
          bypassed: true,
          thresholdDbu: 0,
          releaseRaw: 0,
          attackRaw: 0,
        }),
      ),
    ).toBe("f0 12 00 1e 00 00 00 00 01 50 00 00 f7");
  });

  // The first `0x1e` ever addressed to input B, and the first proof that the command reads its
  // channel byte at all. Two captures were needed: `_06` wrote it, a `Stereo` switch then returned
  // the byte to input A's value, and only the repeat in `_13` — with nothing behind it — could be
  // read back (`_16`, 0x00af 00 -> 28).
  it("input B, threshold −40 dBu — 2026-09-15_06, _13", () => {
    expect(
      formatHex(
        encodeSetNoiseGate(CHANNEL_INPUT_B, {
          bypassed: true,
          thresholdDbu: -40,
          releaseRaw: 0,
          attackRaw: 0,
        }),
      ),
    ).toBe("f0 12 00 1e 01 00 00 00 01 28 00 00 f7");
  });

  it("both times at 1000 ms — two different raw counts, so two different ladders — 2026-09-08_18", () => {
    expect(
      formatHex(
        encodeSetNoiseGate(CHANNEL_INPUT_A, {
          bypassed: true,
          thresholdDbu: 0,
          releaseRaw: tableValueToRaw(NOISE_GATE_RELEASE, 1000),
          attackRaw: tableValueToRaw(NOISE_GATE_ATTACK, 1000),
        }),
      ),
    ).toBe("f0 12 00 1e 00 00 00 00 01 50 0c 1c f7");
  });

  // The two ladders, walked rung by rung on 2026-09-21 — one cursor-key press per step with the
  // tool's display read off after each. Both had addresses, ranges and no rows until then.
  describe("the two gate time ladders — 2026-09-21_02…_05", () => {
    it("release: 13 rows, coarse below 100 ms and a 100 ms grid above", () => {
      expect(NOISE_GATE_RELEASE.values).toHaveLength(13);
      // rungs 0…3, from 2026-09-21_02 (raw 0 corroborated by 2026-09-08_18)
      expect(rawToTableValue(NOISE_GATE_RELEASE, 0)).toBe(10);
      expect(rawToTableValue(NOISE_GATE_RELEASE, 1)).toBe(25);
      expect(rawToTableValue(NOISE_GATE_RELEASE, 2)).toBe(50);
      expect(rawToTableValue(NOISE_GATE_RELEASE, 3)).toBe(100);
      // rungs 4…12, from 2026-09-21_03
      expect(rawToTableValue(NOISE_GATE_RELEASE, 4)).toBe(200);
      expect(rawToTableValue(NOISE_GATE_RELEASE, 12)).toBe(1000);
      // the manual's range, both ends [Manual lines 794]
      expect(rawToTableValue(NOISE_GATE_RELEASE, 0)).toBe(10);
      expect(rawToTableValue(NOISE_GATE_RELEASE, NOISE_GATE_RELEASE.values.length - 1)).toBe(1000);
    });

    it("attack: 29 rows in four step segments — 1, 5, 10 and 100 ms", () => {
      expect(NOISE_GATE_ATTACK.values).toHaveLength(29);
      // rungs 0…13, from 2026-09-21_04 (raw 0 corroborated by 2026-09-08_18)
      expect(rawToTableValue(NOISE_GATE_ATTACK, 0)).toBe(1);
      expect(rawToTableValue(NOISE_GATE_ATTACK, 9)).toBe(10);
      expect(rawToTableValue(NOISE_GATE_ATTACK, 10)).toBe(15);
      expect(rawToTableValue(NOISE_GATE_ATTACK, 13)).toBe(40);
      // rungs 14…28, from 2026-09-21_05
      expect(rawToTableValue(NOISE_GATE_ATTACK, 19)).toBe(100);
      expect(rawToTableValue(NOISE_GATE_ATTACK, 20)).toBe(200);
      expect(rawToTableValue(NOISE_GATE_ATTACK, 28)).toBe(1000);
    });

    // The reason each is a table and not a range with a step: the step changes
    // four times across the attack ladder, so no single `step` is right anywhere above rung 9.
    it("neither ladder has a uniform step", () => {
      const steps = (t: readonly number[]): Set<number> =>
        new Set(t.slice(1).map((v, i) => v - (t[i] as number)));
      expect(steps(NOISE_GATE_ATTACK.values)).toEqual(new Set([1, 5, 10, 100]));
      expect(steps(NOISE_GATE_RELEASE.values)).toEqual(new Set([15, 25, 50, 100]));
    });

    // Read back at input record A +0x08/+0x09 by the closing connect, against this run's own
    // baseline: two addresses changed of 679, both predicted in writing beforehand.
    it("the walks' endpoints are the raw values the closing connect read — 2026-09-21_06", () => {
      expect(tableValueToRaw(NOISE_GATE_RELEASE, 1000)).toBe(0x0c);
      expect(tableValueToRaw(NOISE_GATE_ATTACK, 1000)).toBe(0x1c);
    });

    // A value between two rungs is not a value the device takes, and the table is what says so.
    it("refuses a value that is not on the ladder", () => {
      expect(() => tableValueToRaw(NOISE_GATE_ATTACK, 11)).toThrow(RangeError);
      expect(() => tableValueToRaw(NOISE_GATE_RELEASE, 150)).toThrow(RangeError);
    });
  });

  it("threshold: raw = dBu + 80, three measured points — 2026-09-08_14", () => {
    expect(physicalToRaw(NOISE_GATE_THRESHOLD, -80)).toBe(0);
    expect(physicalToRaw(NOISE_GATE_THRESHOLD, -43)).toBe(37);
    expect(physicalToRaw(NOISE_GATE_THRESHOLD, 0)).toBe(80);
  });
});

describe("AGC — six groups, a pair of fields each — 2026-09-08_16, _17", () => {
  it("expansion pair: time raw 52, threshold raw 50", () => {
    expect(formatHex(encodeSetAgc(CHANNEL_INPUT_A, AGC_GROUP.expansion, 0x34, 0x32))).toBe(
      "f0 12 00 1f 00 01 00 00 00 00 34 32 f7",
    );
  });

  it("compression pair: time raw 52, threshold raw 30", () => {
    expect(formatHex(encodeSetAgc(CHANNEL_INPUT_A, AGC_GROUP.compression, 0x34, 0x1e))).toBe(
      "f0 12 00 1f 00 02 00 00 00 00 34 1e f7",
    );
  });

  it("hold threshold uses the second value byte only", () => {
    expect(formatHex(encodeSetAgc(CHANNEL_INPUT_A, AGC_GROUP.hold, 0x00, 0x31))).toBe(
      "f0 12 00 1f 00 03 00 00 00 00 00 31 f7",
    );
  });

  it("the two ratios, at the values the operator read off the tool", () => {
    expect(formatHex(encodeSetAgc(CHANNEL_INPUT_A, AGC_GROUP.expansionRatio, 0x00, 0x01))).toBe(
      "f0 12 00 1f 00 04 00 00 00 00 00 01 f7",
    );
    expect(formatHex(encodeSetAgc(CHANNEL_INPUT_A, AGC_GROUP.compressionRatio, 0x00, 0x04))).toBe(
      "f0 12 00 1f 00 05 00 00 00 00 00 04 f7",
    );
  });

  it("bypass is group 0, in the second value byte", () => {
    expect(formatHex(encodeSetAgc(CHANNEL_INPUT_A, AGC_GROUP.bypass, 0x00, 0x01))).toBe(
      "f0 12 00 1f 00 00 00 00 00 00 00 01 f7",
    );
  });

  it("the three thresholds are one count per dBu, each landing on the manual's maximum", () => {
    expect(physicalToRaw(AGC_CMP_THRESHOLD, 16)).toBe(0x1e);
    expect(physicalToRaw(AGC_EXP_THRESHOLD, -4)).toBe(0x32);
    expect(physicalToRaw(AGC_HOLD_THRESHOLD, 15)).toBe(0x31);
  });
});

/*
 * The sixth session, 2026-09-08. Three points per threshold instead of one, both ratio ladders read
 * rung by rung, and the frame that finally separates the two time bytes.
 */
describe("AGC — the sixth session's points — 2026-09-08_58…_69", () => {
  it("each threshold now has both ends and a middle point", () => {
    // left ends: _63 line 5215 (Cmp), _58 read off the panel and re-dragged in _65 (Exp),
    // _66 line 9471 (Hold)
    expect(physicalToRaw(AGC_CMP_THRESHOLD, -14)).toBe(0x00);
    expect(physicalToRaw(AGC_EXP_THRESHOLD, -54)).toBe(0x00);
    expect(physicalToRaw(AGC_HOLD_THRESHOLD, -34)).toBe(0x00);
    // middles: _62 line 927 (Exp, -30 dBu), _58 (Cmp +6 dBu, Hold -29 dBu, read against the
    // baseline image 2026-09-08_57)
    expect(physicalToRaw(AGC_EXP_THRESHOLD, -30)).toBe(0x18);
    expect(physicalToRaw(AGC_CMP_THRESHOLD, 6)).toBe(0x14);
    expect(physicalToRaw(AGC_HOLD_THRESHOLD, -29)).toBe(0x05);
  });

  it("the frames the middle and end points came from", () => {
    // 2026-09-08_62 line 927 — Exp Thr to -30 dBu, Exp Time riding along unchanged at raw 0
    expect(formatHex(encodeSetAgc(CHANNEL_INPUT_A, AGC_GROUP.expansion, 0x00, 0x18))).toBe(
      "f0 12 00 1f 00 01 00 00 00 00 00 18 f7",
    );
    // 2026-09-08_63 line 5215 — Cmp Thr at its left stop
    expect(formatHex(encodeSetAgc(CHANNEL_INPUT_A, AGC_GROUP.compression, 0x00, 0x00))).toBe(
      "f0 12 00 1f 00 02 00 00 00 00 00 00 f7",
    );
    // 2026-09-08_66 line 9471 — Hold Thr at its left stop, reachable only with Exp Thr out of the way
    expect(formatHex(encodeSetAgc(CHANNEL_INPUT_A, AGC_GROUP.hold, 0x00, 0x00))).toBe(
      "f0 12 00 1f 00 03 00 00 00 00 00 00 f7",
    );
  });

  it("the two clamped stops of the threshold chain, as the tool sent them", () => {
    // 2026-09-08_67 line 20125 — Hold Thr clamped one count below Cmp Thr = -14 dBu
    expect(physicalToRaw(AGC_HOLD_THRESHOLD, -15)).toBe(0x13);
    expect(formatHex(encodeSetAgc(CHANNEL_INPUT_A, AGC_GROUP.hold, 0x00, 0x13))).toBe(
      "f0 12 00 1f 00 03 00 00 00 00 00 13 f7",
    );
    // 2026-09-08_68 line 731 — Exp Thr clamped one count below Hold Thr = -15 dBu
    expect(physicalToRaw(AGC_EXP_THRESHOLD, -16)).toBe(0x26);
    expect(formatHex(encodeSetAgc(CHANNEL_INPUT_A, AGC_GROUP.expansion, 0x00, 0x26))).toBe(
      "f0 12 00 1f 00 01 00 00 00 00 00 26 f7",
    );
  });

  it("the chain is documented in the order it has to hold, and only as the tool's rule", () => {
    expect(AGC_THRESHOLD_CHAIN).toEqual(["Exp Thr", "Hold Thr", "Cmp Thr"]);
  });

  it("Cmp Ratio is the manual's list reversed, every rung read against a label", () => {
    expect(AGC_CMP_RATIO.values).toEqual([16, 8, 4, 2, 1]);
    expect(rawToTableValue(AGC_CMP_RATIO, 0)).toBe(16); // _58, read off the panel
    expect(rawToTableValue(AGC_CMP_RATIO, 1)).toBe(8); // _59
    expect(rawToTableValue(AGC_CMP_RATIO, 2)).toBe(4); // _60 line 652, again in _62
    expect(rawToTableValue(AGC_CMP_RATIO, 3)).toBe(2); // _61 line 653
    expect(rawToTableValue(AGC_CMP_RATIO, 4)).toBe(1); // _16, fourth session
    expect(rawToTableValue(AGC_CMP_RATIO, 5)).toBeUndefined();
    expect(tableValueToRaw(AGC_CMP_RATIO, 16)).toBe(0);
  });

  it("the Cmp Ratio rungs as frames — 2026-09-08_60 line 652 and _61 line 653", () => {
    expect(formatHex(encodeSetAgc(CHANNEL_INPUT_A, AGC_GROUP.compressionRatio, 0x00, 0x02))).toBe(
      "f0 12 00 1f 00 05 00 00 00 00 00 02 f7",
    );
    expect(formatHex(encodeSetAgc(CHANNEL_INPUT_A, AGC_GROUP.compressionRatio, 0x00, 0x03))).toBe(
      "f0 12 00 1f 00 05 00 00 00 00 00 03 f7",
    );
  });

  it("Exp Ratio keeps its labels rather than being forced into a number", () => {
    expect(AGC_EXP_RATIO_LABELS).toEqual(["1:1", "1:2"]);
  });

  /*
   * H22. The fourth session had both times at raw 0x34 and could not separate them. This frame is
   * the first in any capture with a **non-zero value 1**, so the group's field split is observed
   * rather than inferred — and the closing connect _70 showed +0x0c taking the value while +0x0b
   * stayed 00.
   */
  it("Cmp Time is value 1 of group 2 — 2026-09-08_69 line 873", () => {
    expect(formatHex(encodeSetAgc(CHANNEL_INPUT_A, AGC_GROUP.compression, 0x11, 0x00))).toBe(
      "f0 12 00 1f 00 02 00 00 00 00 11 00 f7",
    );
  });

  // The two time ladders, walked with the cursor keys on 2026-09-25 (eleventh session). Until then
  // they had an address, a documented range and 5 of 106 rows. `Cmp Thr` rides along in value 2 at
  // raw 20 (`14`), the baseline's value, in every frame of the Cmp Time walks.
  describe("the two AGC time ladders — 2026-09-25_02…_09", () => {
    it("Cmp Time walk frames — 2026-09-25_02 line 2561, _06 line 4762, _07 line 1219", () => {
      expect(formatHex(encodeSetAgc(CHANNEL_INPUT_A, AGC_GROUP.compression, 0x0d, 0x14))).toBe(
        "f0 12 00 1f 00 02 00 00 00 00 0d 14 f7",
      );
      expect(formatHex(encodeSetAgc(CHANNEL_INPUT_A, AGC_GROUP.compression, 0x34, 0x14))).toBe(
        "f0 12 00 1f 00 02 00 00 00 00 34 14 f7",
      );
      expect(formatHex(encodeSetAgc(CHANNEL_INPUT_A, AGC_GROUP.compression, 0x30, 0x14))).toBe(
        "f0 12 00 1f 00 02 00 00 00 00 30 14 f7",
      );
    });

    it("Exp Time walk frames — 2026-09-25_09 line 17106 and line 17818", () => {
      expect(formatHex(encodeSetAgc(CHANNEL_INPUT_A, AGC_GROUP.expansion, 0x01, 0x00))).toBe(
        "f0 12 00 1f 00 01 00 00 00 00 01 00 f7",
      );
      expect(formatHex(encodeSetAgc(CHANNEL_INPUT_A, AGC_GROUP.expansion, 0x34, 0x00))).toBe(
        "f0 12 00 1f 00 01 00 00 00 00 34 00 f7",
      );
    });

    it("Cmp Time: 53 rows, displays read against the walk frames", () => {
      expect(AGC_CMP_TIME.values).toHaveLength(53);
      expect(AGC_CMP_TIME.unit).toBe("s");
      // raw 0 also 2026-09-08_58; 1…13 in 2026-09-25_02 (rungs 5…12 confirmed against a given list)
      expect(rawToTableValue(AGC_CMP_TIME, 0)).toBe(0.014);
      expect(rawToTableValue(AGC_CMP_TIME, 13)).toBe(0.027);
      // 14…24 in _03 — raw 17 agrees with the independent reading of 2026-09-08_69
      expect(rawToTableValue(AGC_CMP_TIME, 16)).toBe(0.03);
      expect(rawToTableValue(AGC_CMP_TIME, 17)).toBe(0.032);
      expect(rawToTableValue(AGC_CMP_TIME, 24)).toBe(0.06);
      // the irregular stretch, read up in _04 and freely down in _05, identical both ways
      expect(AGC_CMP_TIME.values.slice(25, 31)).toEqual([0.064, 0.076, 0.08, 0.096, 0.108, 0.128]);
      // 35…52 in _06; raw 48 displays 3,070 twice (_06, _07) — the tool's label, kept verbatim
      expect(rawToTableValue(AGC_CMP_TIME, 38)).toBe(0.256);
      expect(rawToTableValue(AGC_CMP_TIME, 47)).toBe(2.048);
      expect(rawToTableValue(AGC_CMP_TIME, 48)).toBe(3.07);
      expect(rawToTableValue(AGC_CMP_TIME, 52)).toBe(6);
    });

    it("Exp Time: 53 rows, paired to the frames by timestamp", () => {
      expect(AGC_EXP_TIME.values).toHaveLength(53);
      expect(AGC_EXP_TIME.unit).toBe("s");
      // raw 0 also 2026-09-08_58; 1…13 read by hand in 2026-09-25_08 and by the watcher in _09
      expect(rawToTableValue(AGC_EXP_TIME, 0)).toBe(0.057);
      expect(AGC_EXP_TIME.values.slice(6, 14)).toEqual([0.075, 0.111, 0.12, 0.132, 0.141, 0.15, 0.186, 0.204]);
      // _09, second block — every display 81-116 ms after its frame
      expect(rawToTableValue(AGC_EXP_TIME, 15)).toBe(0.3);
      expect(rawToTableValue(AGC_EXP_TIME, 29)).toBe(1.35);
      expect(rawToTableValue(AGC_EXP_TIME, 30)).toBe(1.5);
      expect(rawToTableValue(AGC_EXP_TIME, 46)).toBe(4.8);
      expect(rawToTableValue(AGC_EXP_TIME, 47)).toBe(6);
      // the manual's maximum, 14.4 s [Manual line 847]
      expect(rawToTableValue(AGC_EXP_TIME, 52)).toBe(14.4);
    });

    // Both ladders rise strictly: a repeated or falling row would be a transcription error.
    it("both ladders are strictly increasing", () => {
      for (const t of [AGC_CMP_TIME.values, AGC_EXP_TIME.values]) {
        t.slice(1).forEach((v, i) => expect(v).toBeGreaterThan(t[i] as number));
      }
    });

    // Read back at input record A +0x0b/+0x0c: two addresses changed of 679, both predicted.
    it("the walks' last values are the raw values the closing connect read — 2026-09-25_10", () => {
      expect(tableValueToRaw(AGC_EXP_TIME, 14.4)).toBe(0x34);
      expect(tableValueToRaw(AGC_CMP_TIME, 3.07)).toBe(0x30);
    });

    it("Cmp Time on input B — 2026-09-25_17 line 1121", () => {
      // Display `0,015`; read back at 0x00b4 = 01 in 2026-09-25_21.
      expect(formatHex(encodeSetAgc(CHANNEL_INPUT_B, AGC_GROUP.compression, tableValueToRaw(AGC_CMP_TIME, 0.015), 0x14))).toBe(
        "f0 12 00 1f 01 02 00 00 00 00 01 14 f7",
      );
    });

    it("refuses a value that is not on the ladder", () => {
      expect(() => tableValueToRaw(AGC_CMP_TIME, 3.072)).toThrow(RangeError);
      expect(() => tableValueToRaw(AGC_EXP_TIME, 1.425)).toThrow(RangeError);
    });
  });
});

describe("the feedback eliminator and its selector — 2026-09-08_19, _20, _21, _22", () => {
  it("selector to the feedback eliminator", () => {
    expect(formatHex(encodeSetSubFbkSelector(CHANNEL_INPUT_A, SUB_FBK_SELECTOR.feedbackEliminator))).toBe(
      "f0 12 00 26 00 00 00 00 00 00 00 00 f7",
    );
  });

  // Input B, 2026-09-15_02 and `_14`. The control is per strip — the `Select Fbk/S_H` radio group
  // sits inside each input panel — and the write was read back at 0x00bb (`_04`), which is what
  // lifted input record B +0x13 out of stride-inference.
  it("selector to the feedback eliminator on input B — 2026-09-15_02", () => {
    expect(formatHex(encodeSetSubFbkSelector(CHANNEL_INPUT_B, SUB_FBK_SELECTOR.feedbackEliminator))).toBe(
      "f0 12 00 26 01 00 00 00 00 00 00 00 f7",
    );
  });

  it("selector to sub-harmonics", () => {
    expect(formatHex(encodeSetSubFbkSelector(CHANNEL_INPUT_A, SUB_FBK_SELECTOR.subHarmonics))).toBe(
      "f0 12 00 26 00 00 00 00 00 00 00 01 f7",
    );
  });

  // The test that used to stand here asserted "activation is payload byte 3; byte 4 held 0x01 in
  // both directions and has no reading". Byte 3 is right and byte 4 was `FIX Notch Filter` sitting
  // at its restored value of 1 (2026-09-08_40). The two frames it asserted are kept below — they
  // are still real captures — but they are now encoded through the five-field command, which is
  // what makes the old wording impossible to write again.
  it("0x33 carries five fields — the two 2026-09-08_19/_20 frames, re-read", () => {
    const settings = {
      notchFix: 1,
      type: FEEDBACK_TYPE.speech,
      liveLift: false,
      liftAfterIndex: 0,
    } as const;
    expect(formatHex(encodeSetFeedbackEliminator(CHANNEL_INPUT_A, { ...settings, active: true }))).toBe(
      "f0 12 00 33 00 00 00 01 01 00 00 00 f7",
    );
    expect(formatHex(encodeSetFeedbackEliminator(CHANNEL_INPUT_A, { ...settings, active: false }))).toBe(
      "f0 12 00 33 00 00 00 00 01 00 00 00 f7",
    );
  });

  // The first `0x33` addressed to input B (2026-09-15_08, repeated byte-identically in `_15`), read
  // back at 0x00f0 in `_16`. All five fields travel as always; only `FIX Notch Filter` moved.
  it("0x33 on input B, FIX Notch 5 — 2026-09-15_08, _15", () => {
    expect(
      formatHex(
        encodeSetFeedbackEliminator(CHANNEL_INPUT_B, {
          active: false,
          notchFix: 5,
          type: FEEDBACK_TYPE.speech,
          liveLift: false,
          liftAfterIndex: 0,
        }),
      ),
    ).toBe("f0 12 00 33 01 00 00 00 05 00 00 00 f7");
  });

  it("FIX Notch Filter walks 0…6 at payload byte 4 — 2026-09-08_40", () => {
    const wire = [
      "f0 12 00 33 00 00 00 00 00 00 00 00 f7",
      "f0 12 00 33 00 00 00 00 01 00 00 00 f7",
      "f0 12 00 33 00 00 00 00 02 00 00 00 f7",
      "f0 12 00 33 00 00 00 00 03 00 00 00 f7",
      "f0 12 00 33 00 00 00 00 04 00 00 00 f7",
      "f0 12 00 33 00 00 00 00 05 00 00 00 f7",
      "f0 12 00 33 00 00 00 00 06 00 00 00 f7",
    ];
    wire.forEach((bytes, notchFix) => {
      expect(
        formatHex(
          encodeSetFeedbackEliminator(CHANNEL_INPUT_A, {
            active: false,
            notchFix,
            type: FEEDBACK_TYPE.speech,
            liveLift: false,
            liftAfterIndex: 0,
          }),
        ),
        `FIX Notch Filter ${notchFix}`,
      ).toBe(bytes);
    });
  });

  it("Fbk Type walks its four presets at payload byte 5 — 2026-09-08_41", () => {
    const wire: readonly (readonly [FeedbackType, string])[] = [
      [FEEDBACK_TYPE.speech, "f0 12 00 33 00 00 00 00 06 00 00 00 f7"],
      [FEEDBACK_TYPE.lowMusic, "f0 12 00 33 00 00 00 00 06 01 00 00 f7"],
      [FEEDBACK_TYPE.midMusic, "f0 12 00 33 00 00 00 00 06 02 00 00 f7"],
      [FEEDBACK_TYPE.highMusic, "f0 12 00 33 00 00 00 00 06 03 00 00 f7"],
    ];
    for (const [type, bytes] of wire) {
      expect(
        formatHex(
          encodeSetFeedbackEliminator(CHANNEL_INPUT_A, {
            active: false,
            notchFix: 6,
            type,
            liveLift: false,
            liftAfterIndex: 0,
          }),
        ),
      ).toBe(bytes);
    }
  });

  it("Lift After walks all fifteen entries at payload byte 7 — 2026-09-08_42", () => {
    // The whole dropdown, top to bottom, with the labels the operator read off the tool.
    expect(FEEDBACK_LIFT_AFTER.values).toEqual([
      5, 10, 20, 40, 60, 120, 180, 240, 300, 600, 1200, 1800, 2400, 3000, 3600,
    ]);
    for (let index = 0; index <= FEEDBACK_LIFT_AFTER_MAX; index += 1) {
      const bytes = formatHex(
        encodeSetFeedbackEliminator(CHANNEL_INPUT_A, {
          active: false,
          notchFix: 6,
          type: FEEDBACK_TYPE.highMusic,
          liveLift: false,
          liftAfterIndex: index,
        }),
      );
      const hex = index.toString(16).padStart(2, "0");
      expect(bytes, `Lift After index ${index}`).toBe(`f0 12 00 33 00 00 00 00 06 03 00 ${hex} f7`);
    }
  });

  it("Enable Live Lift is payload byte 6, with the other four re-sent — 2026-09-08_43", () => {
    expect(
      formatHex(
        encodeSetFeedbackEliminator(CHANNEL_INPUT_A, {
          active: false,
          notchFix: 6,
          type: FEEDBACK_TYPE.highMusic,
          liveLift: true,
          liftAfterIndex: FEEDBACK_LIFT_AFTER_MAX,
        }),
      ),
    ).toBe("f0 12 00 33 00 00 00 00 06 03 01 0e f7");
  });

  it("the two clears are one command with an operand — 2026-09-08_50, _51", () => {
    expect(formatHex(encodeClearFeedbackNotches(CHANNEL_INPUT_A, FEEDBACK_CLEAR_SCOPE.live))).toBe(
      "f0 12 00 35 00 00 00 00 00 00 00 00 f7",
    );
    expect(formatHex(encodeClearFeedbackNotches(CHANNEL_INPUT_A, FEEDBACK_CLEAR_SCOPE.liveAndFixed))).toBe(
      "f0 12 00 35 00 01 00 00 00 00 00 00 f7",
    );
  });

  it("sensitivity is displayed − 1, all four presets in one frame — 2026-09-08_47, _48, _49", () => {
    expect(
      formatHex(encodeSetFeedbackSensitivity(CHANNEL_INPUT_A, { speech: 1, lowMusic: 9, midMusic: 8, highMusic: 7 })),
    ).toBe("f0 12 00 37 00 00 00 00 00 08 07 06 f7");
    expect(
      formatHex(encodeSetFeedbackSensitivity(CHANNEL_INPUT_A, { speech: 1, lowMusic: 3, midMusic: 5, highMusic: 10 })),
    ).toBe("f0 12 00 37 00 00 00 00 00 02 04 09 f7");
    expect(
      formatHex(encodeSetFeedbackSensitivity(CHANNEL_INPUT_A, { speech: 7, lowMusic: 3, midMusic: 5, highMusic: 10 })),
    ).toBe("f0 12 00 37 00 00 00 00 06 02 04 09 f7");
  });

  // 2026-09-15_03. The `EditType` dialog was opened from **input B's** eliminator panel, displayed
  // input A's values, and its OK wrote channel 0x00 — the second control on this device that sits in
  // a strip and addresses input A regardless, after `Source`. So the frame below is what input B's
  // dialog produces, and CHANNEL_INPUT_A is not a mistake in the call.
  //
  // It does not settle H25. It shows the *tool* keeps one sensitivity set; whether the *device* has
  // a second one for input B in the never-read gap 0x0038…0x003f would take an injected 0x37 with
  // channel 0x01, and injection has never been armed on this unit.
  it("the dialog opened on input B still writes channel 0x00 — 2026-09-15_03", () => {
    expect(
      formatHex(encodeSetFeedbackSensitivity(CHANNEL_INPUT_A, { speech: 3, lowMusic: 9, midMusic: 8, highMusic: 7 })),
    ).toBe("f0 12 00 37 00 00 00 00 02 08 07 06 f7");
  });

  it("sensitivity refuses the manual's range read as raw — the off-by-one is the point", () => {
    // Displayed 1…10 is raw 0…9. A caller that passed the raw domain would be wrong by one at every
    // value, so 0 and 11 must both be refused rather than clamped.
    for (const bad of [0, 11]) {
      expect(() =>
        encodeSetFeedbackSensitivity(CHANNEL_INPUT_A, { speech: bad, lowMusic: 5, midMusic: 5, highMusic: 5 }),
      ).toThrow(RangeError);
    }
    expect(rawToPhysical(FEEDBACK_SENSITIVITY, 0)).toBe(1);
    expect(rawToPhysical(FEEDBACK_SENSITIVITY, 9)).toBe(10);
  });

  it("0x38 reaches input B — 2026-09-25_20 line 920", () => {
    // The drag's last frame: mix 10 %, bypass and filter untouched at the baseline's 1 and 24-36 Hz.
    // Read back at 0x010b = 0a in 2026-09-25_21.
    expect(
      formatHex(
        encodeSetSubHarmonics(CHANNEL_INPUT_B, {
          subparam: SUB_HARMONICS_SUBPARAM.mixOrBypass,
          bypassed: true,
          mixPercent: 10,
          filter: SUB_HARMONICS_FILTER.hz24to36,
        }),
      ),
    ).toBe("f0 12 00 38 01 00 00 00 00 01 0a 00 f7");
  });

  it("0x38 carries mix, bypass and filter plus the id of the group touched — 2026-09-08_34…_37", () => {
    expect(
      formatHex(
        encodeSetSubHarmonics(CHANNEL_INPUT_A, {
          subparam: SUB_HARMONICS_SUBPARAM.mixOrBypass,
          bypassed: true,
          mixPercent: 0,
          filter: SUB_HARMONICS_FILTER.hz24to36,
        }),
      ),
      "2026-09-08_34, first frame of the drag",
    ).toBe("f0 12 00 38 00 00 00 00 00 01 00 00 f7");

    expect(
      formatHex(
        encodeSetSubHarmonics(CHANNEL_INPUT_A, {
          subparam: SUB_HARMONICS_SUBPARAM.mixOrBypass,
          bypassed: false,
          mixPercent: 100,
          filter: SUB_HARMONICS_FILTER.hz24to36,
        }),
      ),
      "2026-09-08_35, bypass off with the mix re-sent",
    ).toBe("f0 12 00 38 00 00 00 00 00 00 64 00 f7");

    expect(
      formatHex(
        encodeSetSubHarmonics(CHANNEL_INPUT_A, {
          subparam: SUB_HARMONICS_SUBPARAM.filter,
          bypassed: false,
          mixPercent: 100,
          filter: SUB_HARMONICS_FILTER.hz36to56,
        }),
      ),
      "2026-09-08_36, the filter frame — note the id at payload byte 1",
    ).toBe("f0 12 00 38 00 01 00 00 00 00 64 01 f7");

    expect(
      formatHex(
        encodeSetSubHarmonics(CHANNEL_INPUT_A, {
          subparam: SUB_HARMONICS_SUBPARAM.mixOrBypass,
          bypassed: false,
          mixPercent: 47,
          filter: SUB_HARMONICS_FILTER.hz36to56,
        }),
      ),
      "2026-09-08_37, mix 47 with the filter retained",
    ).toBe("f0 12 00 38 00 00 00 00 00 00 2f 01 f7");
  });

  it("the sub-harmonics mix is an identity across its whole range", () => {
    expect(rawToPhysical(SUB_HARMONICS_MIX, 0)).toBe(0);
    expect(rawToPhysical(SUB_HARMONICS_MIX, 0x2f)).toBe(47);
    expect(rawToPhysical(SUB_HARMONICS_MIX, 0x64)).toBe(100);
    expect(() =>
      encodeSetSubHarmonics(CHANNEL_INPUT_A, {
        subparam: SUB_HARMONICS_SUBPARAM.mixOrBypass,
        bypassed: false,
        mixPercent: 101,
        filter: SUB_HARMONICS_FILTER.hz24to36,
      }),
    ).toThrow(RangeError);
  });
});

describe("the addresses the closing connect bound — 2026-09-06_32", () => {
  // Predicted in writing before the capture; eleven bytes predicted, eleven moved.
  const expected: readonly (readonly [number, string])[] = [
    [0x0112, "limiter attack"],
    [0x0113, "limiter release"],
    [0x0114, "limiter amplitude"],
    [0x0118, "polarity (0 = Normal, 1 = Invert)"],
    [0x0119, "compressor threshold"],
    [0x011a, "compressor ratio"],
    [0x011b, "compressor knee"],
    [0x011c, "compressor release"],
    [0x011d, "compressor attack"],
    [0x011e, "HPF frequency 1, 16-bit big-endian, Hz"],
    [0x0120, "HPF filter type, 0…11"],
    [0x0122, "HPF frequency 2, 16-bit big-endian, Hz"],
  ];

  for (const [address, label] of expected) {
    it(`0x${address.toString(16).padStart(4, "0")} is ${label}`, () => {
      expect(locateAddress(address)?.field?.label).toBe(label);
    });
  }

  it("the mute state is a bitmask at 0x027a, not a byte per channel — H15", () => {
    expect(locateAddress(0x027a)?.field?.label).toBe("mute bitmask, bit n = channel n, set = muted");
    // Outputs 3-6 are channels 4-7. The observed `f0` is what that reads as, and the reversed bit
    // order — the only competing reading — would have been `0f`.
    const muted = [4, 5, 6, 7].reduce((mask, channel) => mask | (1 << channel), 0);
    expect(muted).toBe(0xf0);
    expect(muted & ~(1 << 5)).toBe(0xd0); // output 4 unmuted, 2026-09-06_31
  });

  it("EQ Byp is at 0x0278, and input record +0x13 is not it — H16 refuted", () => {
    expect(locateAddress(0x0278)?.field?.label).toBe(
      "EQ Byp bitmask, bit n = channel n: 0 = input A, 1 = input B, 2…7 = output 1…6 (1 = bypassed)",
    );
    // +0x13 held `01` at the baseline while EQ Byp was off, and did not move when it went on — the
    // third reading to die on that byte. The fourth, "no candidate left", died on 2026-09-08: it is
    // the feedback-eliminator / sub-harmonics selector, and the test below is the one that holds.
    expect(locateAddress(0x0053)?.field?.label).not.toBe(
      "unknown parameter — not a channel index, not Sel EQ, not EQ Byp",
    );
  });
});

describe("gain, polarity, mute, matrix and crossover on the remaining outputs — 2026-09-27_36…_55, read back in _45 and _57", () => {
  const ch = (output: number) => CHANNEL_OUTPUT_BASE + output - 1;

  for (const [output, source] of [
    [3, "2026-09-27_36, line 410"],
    [4, "2026-09-27_37, line 406"],
    [5, "2026-09-27_38, line 407"],
    [6, "2026-09-27_39, line 410"],
  ] as const) {
    it(`output ${output} gain -15.0 dB — ${source}`, () => {
      expect(formatHex(encodeSetGain(ch(output), -15))).toBe(
        `f0 12 00 01 0${ch(output).toString(16)} 00 00 00 00 00 00 fa f7`,
      );
    });
  }

  it("output 5 polarity Invert re-sends the gain, inside a mute bracket that restores 'muted' — 2026-09-27_40, lines 404-408", () => {
    expect(formatHex(encodeSetMute(ch(5), true))).toBe("f0 12 00 09 06 00 00 00 00 00 00 01 f7");
    expect(formatHex(encodeSetGain(ch(5), -15, POLARITY.invert))).toBe("f0 12 00 01 06 00 00 00 00 00 01 fa f7");
  });

  it("mute on output 2, unmute on outputs 5 and 6 — 2026-09-27_41 line 402, _42 line 399, _43 line 400", () => {
    expect(formatHex(encodeSetMute(ch(2), true))).toBe("f0 12 00 09 03 00 00 00 00 00 00 01 f7");
    expect(formatHex(encodeSetMute(ch(5), false))).toBe("f0 12 00 09 06 00 00 00 00 00 00 00 f7");
    expect(formatHex(encodeSetMute(ch(6), false))).toBe("f0 12 00 09 07 00 00 00 00 00 00 00 f7");
  });

  it("matrix source on outputs 1, 2, 4, 5, 6, all three values written — 2026-09-27_46…_50", () => {
    expect(formatHex(encodeSetOutputSource(ch(1), OUTPUT_SOURCE.inputB))).toBe("f0 12 00 08 02 00 00 00 00 00 00 01 f7");
    expect(formatHex(encodeSetOutputSource(ch(2), OUTPUT_SOURCE.sumAB))).toBe("f0 12 00 08 03 00 00 00 00 00 00 02 f7");
    expect(formatHex(encodeSetOutputSource(ch(4), OUTPUT_SOURCE.inputA))).toBe("f0 12 00 08 05 00 00 00 00 00 00 00 f7");
    expect(formatHex(encodeSetOutputSource(ch(5), OUTPUT_SOURCE.inputB))).toBe("f0 12 00 08 06 00 00 00 00 00 00 01 f7");
    expect(formatHex(encodeSetOutputSource(ch(6), OUTPUT_SOURCE.inputA))).toBe("f0 12 00 08 07 00 00 00 00 00 00 00 f7");
  });

  it("a frequency step on a bypassed filter still writes the pair — 2026-09-27_51 lines 420/422, _52, _55", () => {
    const bypassed = { type: CROSSOVER_TYPE.bypass, q1: 0.4 } as const;
    expect(formatHex(encodeSetCrossoverCellQ(0.4))).toBe("f0 12 00 19 07 00 00 00 00 00 00 00 f7");
    expect(
      formatHex(encodeSetCrossover(ch(4), { ...bypassed, filter: CROSSOVER_FILTER.highPass, frequency1Hz: 21, frequency2Hz: 20 })),
    ).toBe("f0 12 00 04 05 00 00 15 00 07 00 14 f7");
    expect(
      formatHex(encodeSetCrossover(ch(5), { ...bypassed, filter: CROSSOVER_FILTER.lowPass, frequency1Hz: 19999, frequency2Hz: 20000 })),
    ).toBe("f0 12 00 04 06 01 4e 1f 00 07 4e 20 f7");
    expect(
      formatHex(encodeSetCrossover(ch(6), { ...bypassed, filter: CROSSOVER_FILTER.highPass, frequency1Hz: 21, frequency2Hz: 20 })),
    ).toBe("f0 12 00 04 07 00 00 15 00 07 00 14 f7");
  });

  it("the read addresses these writes moved are verified — closing connects 2026-09-27_45 and _57", () => {
    for (let k = 0; k < 6; k++) {
      const base = 0x0110 + 0x38 * k;
      expect(locateAddress(base)?.field?.evidence).toBe("verified");
      expect(locateAddress(base + 0x01)?.field?.evidence).toBe("verified");
      expect(locateAddress(0x0270 + k)?.field?.evidence).toBe("verified");
    }
    expect(locateAddress(0x01f0 + 0x08)?.field).toMatchObject({ label: "polarity (0 = Normal, 1 = Invert)", evidence: "verified" });
    expect(locateAddress(0x01b8 + 0x0e)?.field?.evidence).toBe("verified");
    expect(locateAddress(0x0228 + 0x0e)?.field?.evidence).toBe("verified");
    expect(locateAddress(0x01f0 + 0x15)?.field?.evidence).toBe("verified");
    // Re-sent unchanged beside the frequency, never moved in a read-back.
    expect(locateAddress(0x0148 + 0x10)?.field?.evidence).toBe("probable");
    expect(locateAddress(0x0180 + 0x19)?.field?.evidence).toBe("probable");
  });
});

describe("Copy OUT is a macro over the known output commands — 2026-09-27_63, lines 417…445", () => {
  // Low-A -> Low-B with output 1 at -15 dB. Sent in this order with channel 03; no 0x08, no 0x09, no
  // name write — the matrix source, the mute and the name stay the target's (read back in _68).
  it("sends the gain twice, the target's old value first", () => {
    expect(formatHex(encodeSetGain(CHANNEL_OUTPUT_BASE + 1, 0))).toBe("f0 12 00 01 03 00 00 00 00 01 00 90 f7");
    expect(formatHex(encodeSetGain(CHANNEL_OUTPUT_BASE + 1, -15))).toBe("f0 12 00 01 03 00 00 00 00 00 00 fa f7");
  });
});

describe("polarity on outputs 2, 3, 4, 6 and the HPF type on outputs 4…6 — 2026-09-27_95…_101, read in _103", () => {
  const ch = (output: number) => CHANNEL_OUTPUT_BASE + output - 1;

  it("inverts at 0 dB, inside a bracket that restores each output's mute state", () => {
    // _95: output 2 unmuted -> bracket closes 00; _96…_98: muted -> both bracket frames 01.
    expect(formatHex(encodeSetMute(ch(2), true))).toBe("f0 12 00 09 03 00 00 00 00 00 00 01 f7");
    expect(formatHex(encodeSetGain(ch(2), 0, POLARITY.invert))).toBe("f0 12 00 01 03 00 00 00 00 01 01 90 f7");
    expect(formatHex(encodeSetMute(ch(2), false))).toBe("f0 12 00 09 03 00 00 00 00 00 00 00 f7");
    for (const output of [3, 4, 6]) {
      expect(formatHex(encodeSetGain(ch(output), 0, POLARITY.invert))).toBe(
        `f0 12 00 01 0${ch(output).toString(16)} 00 00 00 00 01 01 90 f7`,
      );
    }
  });

  it("writes the HPF type with the frequency left at 20 Hz — _99, _100, _101", () => {
    const hpf = { filter: CROSSOVER_FILTER.highPass, q1: 0.4, frequency1Hz: 20, frequency2Hz: 20 } as const;
    expect(formatHex(encodeSetCrossover(ch(4), { ...hpf, type: CROSSOVER_TYPE.butterworth12 }))).toBe(
      "f0 12 00 04 05 00 00 14 02 07 00 14 f7",
    );
    expect(formatHex(encodeSetCrossover(ch(5), { ...hpf, type: 0x07 }))).toBe("f0 12 00 04 06 00 00 14 07 07 00 14 f7");
    expect(formatHex(encodeSetCrossover(ch(6), { ...hpf, type: 0x08 }))).toBe("f0 12 00 04 07 00 00 14 08 07 00 14 f7");
  });

  it("marks polarity verified on every output and the HPF type on outputs 4…6", () => {
    for (let k = 0; k < 6; k++) expect(locateAddress(0x0110 + 0x38 * k + 0x08)?.field?.evidence).toBe("verified");
    for (const k of [3, 4, 5]) expect(locateAddress(0x0110 + 0x38 * k + 0x10)?.field?.evidence).toBe("verified");
  });
});

describe("the remaining coverage gaps — 2026-09-27_107…_204, read back in _128, _145, _174, _206", () => {
  const ch = (output: number) => CHANNEL_OUTPUT_BASE + output - 1;
  const peq = { type: 0x00, frequencyHz: 1100, q: 1, dB: 0, bypassed: false } as const;

  it("output PEQ: every band of every output, and band bypass on outputs 3…6 — _107…_125", () => {
    expect(formatHex(encodeSetPeqBand(ch(2), 1, peq))).toBe("f0 12 00 05 03 01 00 00 04 4c 07 18 f7");
    expect(formatHex(encodeSetPeqBand(ch(6), 3, peq))).toBe("f0 12 00 05 07 03 00 00 04 4c 07 18 f7");
    expect(formatHex(encodeSetPeqBand(ch(3), 0, { ...peq, bypassed: true }))).toBe("f0 12 00 05 04 00 01 00 04 4c 07 18 f7");
    // _126: output 6 band 2 set to type 4 (`H-Pass Q`) by clicking its `Shape Filter` label.
    expect(formatHex(encodeSetPeqBand(ch(6), 1, { ...peq, type: 0x04 }))).toBe("f0 12 00 05 07 01 00 04 04 4c 07 18 f7");
  });

  it("crossover: custom types expose the Q cells, cell 2 goes through 0x19 — _131…_143", () => {
    const custom24 = { filter: CROSSOVER_FILTER.highPass, type: 0x0b, q1: 0.45, frequency1Hz: 20, frequency2Hz: 20 } as const;
    expect(formatHex(encodeSetCrossover(ch(4), custom24))).toBe("f0 12 00 04 05 00 00 14 0b 08 00 14 f7");
    expect(formatHex(encodeSetCrossoverCellQ(0.45))).toBe("f0 12 00 19 08 00 00 00 00 00 00 00 f7");
    expect(
      formatHex(encodeSetCrossover(ch(6), { ...custom24, filter: CROSSOVER_FILTER.lowPass, frequency1Hz: 19999, frequency2Hz: 20000 })),
    ).toBe("f0 12 00 04 07 01 4e 1f 0b 08 4e 20 f7");
  });

  it("input A: GEQ bands 3…15, PEQ bands 2…7 — _146…_165", () => {
    expect(formatHex(encodeSetGeqBand(CHANNEL_INPUT_A, 2, 3))).toBe("f0 12 00 05 00 02 00 00 00 00 00 1e f7");
    expect(formatHex(encodeSetGeqBand(CHANNEL_INPUT_A, 14, 3))).toBe("f0 12 00 05 00 0e 00 00 00 00 00 1e f7");
    expect(formatHex(encodeSetEqMode(CHANNEL_INPUT_A, EQ_MODE.peq7))).toBe("f0 12 00 25 00 00 00 00 00 00 00 01 f7");
    expect(formatHex(encodeSetPeqBand(CHANNEL_INPUT_A, 6, { ...peq, type: 0x02 }))).toBe("f0 12 00 05 00 06 00 02 04 4c 07 18 f7");
  });

  it("input B: Sel EQ, band bypass — _166, _167", () => {
    expect(formatHex(encodeSetEqMode(CHANNEL_INPUT_B, EQ_MODE.peq7))).toBe("f0 12 00 25 01 00 00 00 00 00 00 01 f7");
    expect(formatHex(encodeSetPeqBand(CHANNEL_INPUT_B, 0, { type: 0x01, frequencyHz: 1000, q: 1, dB: 0, bypassed: true }))).toBe(
      "f0 12 00 05 01 00 01 01 03 e8 07 18 f7",
    );
  });

  it("marks the fields these runs moved as verified", () => {
    for (let k = 0; k < 6; k++) {
      const base = 0x0110 + 0x38 * k;
      for (const o of [0x02, 0x03, 0x0a, 0x0b, 0x0c, 0x0d, 0x30]) expect(locateAddress(base + o)?.field?.evidence).toBe("verified");
      for (let b = 0; b < 4; b++) expect(locateAddress(base + 0x1c + 5 * b)?.field?.evidence).toBe("verified");
    }
    for (let b = 0; b < 15; b++) expect(locateAddress(0x0040 + 0x14 + b)?.field?.evidence).toBe("verified");
    for (let b = 0; b < 7; b++) expect(locateAddress(0x0040 + 0x23 + 5 * b)?.field?.evidence).toBe("verified");
    for (const a of [0x00ba, 0x00b3, 0x010a, 0x010c]) expect(locateAddress(a)?.field?.evidence).toBe("verified");
  });
});

describe("input B EQ bands and crossover frequency 2 — 2026-09-27_210…_232, read back in _234", () => {
  it("writes input B's GEQ bands 2…15 and PEQ bands 2…7 with channel 01", () => {
    expect(formatHex(encodeSetGeqBand(CHANNEL_INPUT_B, 1, 3))).toBe("f0 12 00 05 01 01 00 00 00 00 00 1e f7");
    expect(formatHex(encodeSetGeqBand(CHANNEL_INPUT_B, 14, 3))).toBe("f0 12 00 05 01 0e 00 00 00 00 00 1e f7");
    const peq = { type: 0x00, frequencyHz: 1100, q: 1, dB: 0, bypassed: false } as const;
    expect(formatHex(encodeSetPeqBand(CHANNEL_INPUT_B, 1, peq))).toBe("f0 12 00 05 01 01 00 00 04 4c 07 18 f7");
    expect(formatHex(encodeSetPeqBand(CHANNEL_INPUT_B, 6, { ...peq, type: 0x02 }))).toBe("f0 12 00 05 01 06 00 02 04 4c 07 18 f7");
    for (let b = 0; b < 15; b++) expect(locateAddress(0x00a8 + 0x14 + b)?.field?.evidence).toBe("verified");
    for (let b = 0; b < 7; b++) expect(locateAddress(0x00a8 + 0x23 + 5 * b)?.field?.evidence).toBe("verified");
  });

  it("writes frequency 2 of a Custom -24 filter at offsets 10-11 — _232", () => {
    expect(
      formatHex(
        encodeSetCrossover(CHANNEL_OUTPUT_BASE + 3, { filter: CROSSOVER_FILTER.highPass, type: 0x0b, q1: 0.4, frequency1Hz: 20, frequency2Hz: 21 }),
      ),
    ).toBe("f0 12 00 04 05 00 00 14 0b 07 00 15 f7");
    expect(locateAddress(0x01b8 + 0x12)?.field?.evidence).toBe("verified");
  });
});

describe("input B feedback eliminator selector and clears — 2026-09-27_238…_240, read back in _242", () => {
  it("sends the selector and both clears with channel 01", () => {
    expect(formatHex(encodeSetSubFbkSelector(CHANNEL_INPUT_B, SUB_FBK_SELECTOR.feedbackEliminator))).toBe(
      "f0 12 00 26 01 00 00 00 00 00 00 00 f7",
    );
    expect(formatHex(encodeClearFeedbackNotches(CHANNEL_INPUT_B, FEEDBACK_CLEAR_SCOPE.live))).toBe("f0 12 00 35 01 00 00 00 00 00 00 00 f7");
    expect(formatHex(encodeClearFeedbackNotches(CHANNEL_INPUT_B, FEEDBACK_CLEAR_SCOPE.liveAndFixed))).toBe(
      "f0 12 00 35 01 01 00 00 00 00 00 00 f7",
    );
  });
});
