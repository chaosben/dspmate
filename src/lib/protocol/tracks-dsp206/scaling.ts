/**
 * t.racks DSP 206 — raw ⇄ physical scaling for every parameter the tool writes.
 *
 * Source: protocol/parameters.md. Every law here was derived from points the
 * tool displayed while the frame carried the raw value, both range ends reached with the control's
 * stops; the points are in the golden test beside this file. Nothing here touches a frame or an
 * offset — encoding lives in commands.ts, offsets in state.ts.
 *
 * Two laws are not affine and are written as what they are: the gain law has a knee at −20 dB
 * (`GAIN_LOW` / `GAIN_HIGH`, two affine segments sharing raw 80), and the frequency ladder is
 * logarithmic (`frequencyHz`). The PEQ Q is a table the tool owns (`PEQ_Q_VALUES`).
 */

import { type AffineScaling, type TableScaling, physicalRange, physicalToRaw, rawToPhysical } from "../scaling.ts";

// --- gain and crosspoint level ------------------------------------------------------------------

/** Gain below the knee: `raw = (dB + 60) × 2`, raw 0…80 = −60.0…−20.0 dB, 0.5 dB steps. */
export const GAIN_LOW: AffineScaling = { factor: 2, offset: 120, rawMin: 0, rawMax: 80, step: 0.5, unit: "dB" };
/** Gain above the knee: `raw = 80 + (dB + 20) × 10`, raw 80…400 = −20.0…+12.0 dB, 0.1 dB steps. */
export const GAIN_HIGH: AffineScaling = { factor: 10, offset: 280, rawMin: 80, rawMax: 400, step: 0.1, unit: "dB" };
/** The highest raw gain the tool sends — `+12.0dB` on every channel. */
export const GAIN_RAW_MAX = 400;
/**
 * The matrix crosspoint level has the gain law but the tool stops at `+0.0dB` = raw 280
 * (parameters.md, *Matrix*); whether the device takes more is not tested.
 */
export const CROSSPOINT_RAW_MAX = 280;

/** Raw gain (or crosspoint level) → dB. */
export function gainDb(raw: number, rawMax: number = GAIN_RAW_MAX): number {
  if (!Number.isInteger(raw) || raw < 0 || raw > rawMax) throw new RangeError(`raw gain ${raw} is outside 0…${rawMax}`);
  return raw <= GAIN_LOW.rawMax ? rawToPhysical(GAIN_LOW, raw) : rawToPhysical(GAIN_HIGH, raw);
}

/** dB → raw gain on the segment the value falls in; refuses anything beyond `rawMax`. */
export function gainRaw(dB: number, rawMax: number = GAIN_RAW_MAX): number {
  const raw = dB < physicalRange(GAIN_HIGH).min ? physicalToRaw(GAIN_LOW, dB) : physicalToRaw(GAIN_HIGH, dB);
  if (raw > rawMax) throw new RangeError(`${dB} dB is above the tool's stop (raw ${raw} > ${rawMax})`);
  return raw;
}

// --- delay --------------------------------------------------------------------------------------

/** Delay in samples at 96 kHz: `raw = ms × 96`, raw 0…65280 = 0…680 ms. */
export const DELAY: AffineScaling = { factor: 96, offset: 0, rawMin: 0, rawMax: 65280, step: 1 / 96, unit: "ms" };

/** The delay unit is display state (parameters.md, *Delay unit*): `15 <unit>`, image `0x398`. */
export const DELAY_UNITS = ["ms", "m", "ft"] as const;
export type DelayUnit = (typeof DELAY_UNITS)[number];

// --- frequency ladder (HP/LP and PEQ) -----------------------------------------------------------

/** Highest frequency index — `20.16KHz`; index 0 is `19.7Hz`. */
export const FREQUENCY_INDEX_MAX = 300;

/** `f = 1000 · 2^((index − 170) / 30)` Hz — 1/30 octave per step, 1 kHz at index 170. */
export function frequencyHz(index: number): number {
  if (!Number.isInteger(index) || index < 0 || index > FREQUENCY_INDEX_MAX) {
    throw new RangeError(`frequency index ${index} is outside 0…${FREQUENCY_INDEX_MAX}`);
  }
  return 1000 * 2 ** ((index - 170) / 30);
}

/** The frequency as the tool writes it: one decimal below 1 kHz, hundredths of a kilohertz from there on. */
export function displayedHz(index: number): number {
  const hz = frequencyHz(index);
  return hz < 1000 ? Math.round(hz * 10) / 10 : Math.round(hz / 10) * 10;
}

/** Nearest index on the ladder; refuses a frequency that rounds outside it. */
export function frequencyIndex(hz: number): number {
  const index = Math.round(170 + 30 * Math.log2(hz / 1000));
  if (!(index >= 0 && index <= FREQUENCY_INDEX_MAX)) {
    throw new RangeError(`${hz} Hz is outside the ladder (index ${index}, valid 0…${FREQUENCY_INDEX_MAX})`);
  }
  return index;
}

// --- EQ -----------------------------------------------------------------------------------------

/** GEQ band gain and PEQ band gain: `raw = (dB + 12) × 10`, raw 0…240 = −12.0…+12.0 dB. */
export const EQ_GAIN: AffineScaling = { factor: 10, offset: 120, rawMin: 0, rawMax: 240, step: 0.1, unit: "dB" };

/** PEQ Q by raw index, every row as the tool displays it. No formula gives these: the tool rounds unevenly. */
export const PEQ_Q_VALUES = [
  0.4, 0.42, 0.45, 0.47, 0.5, 0.53, 0.56, 0.59, 0.63, 0.67, 0.71, 0.75, 0.79, 0.84, 0.89, 0.94, 1,
  1.06, 1.12, 1.19, 1.26, 1.3, 1.4, 1.5, 1.6, 1.7, 1.8, 1.9, 2, 2.1, 2.2, 2.4, 2.5, 2.7,
  2.8, 3, 3.2, 3.4, 3.6, 3.8, 4, 4.2, 4.5, 4.8, 5, 5.3, 5.7, 6, 6.3, 6.7, 7.1,
  7.6, 8, 8.5, 9, 9.5, 10.1, 10.7, 11.3, 12, 12.7, 13.5, 14, 15, 16, 17, 18, 19,
  20, 21, 23, 24, 25, 27, 29, 30, 32, 34, 36, 38, 40, 43, 45, 48, 51,
  54, 57, 60, 64, 68, 72, 76, 81, 85, 91, 96, 102, 108, 114, 121, 128,
] as const;
/** Highest PEQ Q index, `128.00`. */
export const PEQ_Q_INDEX_MAX = PEQ_Q_VALUES.length - 1;

/** PEQ band type, the tool's list order. */
export const PEQ_TYPES = [
  "Peak", "Low Shelf", "High Shelf", "LP -6dB", "LP -12dB", "HP -6dB", "HP -12dB", "Allpass1", "Allpass2",
] as const;

/**
 * HP/LP type byte: `00` = bypassed (no slope held), `01`…`14` = the tool's slope list, 1-based.
 * The labels are the tool's own spelling.
 */
export const FILTER_SLOPES = [
  "BW -6", "BL -6", "BW -12", "BL -12", "LK -12", "BW -18", "BL -18", "BW -24", "BL -24", "LK -24",
  "BW -30", "BL -30", "BW -36", "BL -36", "LK -36", "BW -42", "BL -42", "BW -48", "BL -48", "LK -48",
] as const;
export const FILTER_BYPASSED = 0;

// --- dynamics -----------------------------------------------------------------------------------

/** Gate threshold: `raw = (dB + 90) × 2`, raw 0…180 = −90.0…+0.0 dB. */
export const GATE_THRESHOLD: AffineScaling = { factor: 2, offset: 180, rawMin: 0, rawMax: 180, step: 0.5, unit: "dB" };
/** Compressor and limiter threshold: the gate's law, raw 0…220 = −90.0…+20.0 dB. */
export const DYNAMICS_THRESHOLD: AffineScaling = { factor: 2, offset: 180, rawMin: 0, rawMax: 220, step: 0.5, unit: "dB" };
/** Attack (gate, compressor, limiter): `raw = ms − 1`, raw 0…998 = 1…999 ms. */
export const ATTACK: AffineScaling = { factor: 1, offset: -1, rawMin: 0, rawMax: 998, step: 1, unit: "ms" };
/** Gate hold: `raw = ms − 1`, raw 9…998 = 10…999 ms. */
export const HOLD: AffineScaling = { factor: 1, offset: -1, rawMin: 9, rawMax: 998, step: 1, unit: "ms" };
/** Release (gate, compressor, limiter): `raw = ms − 1`, raw 9…2999 = 10…3000 ms. */
export const RELEASE: AffineScaling = { factor: 1, offset: -1, rawMin: 9, rawMax: 2999, step: 1, unit: "ms" };
/** Compressor knee: `dB = raw`, 0…12 dB. */
export const KNEE: AffineScaling = { factor: 1, offset: 0, rawMin: 0, rawMax: 12, step: 1, unit: "dB" };

/**
 * Compressor ratio, raw 0…15, as `x` in `1:x`. Raw 15 (`Limit`) is ∞:1 — a sentinel, measured flat;
 * raw 0 (`1:1.0`) is "off", measured as no compression. The rungs between were read off the display,
 * and only `1:2.0` and `1:20` were measured on audio.
 */
export const COMPRESSOR_RATIO: TableScaling = {
  values: [1, 1.1, 1.3, 1.5, 1.7, 2, 2.5, 3, 3.5, 4, 5, 6, 8, 10, 20, Number.POSITIVE_INFINITY],
  unit: "ratio",
};
/** The tool's spelling of each ratio row. */
export const COMPRESSOR_RATIO_LABELS = [
  "1:1.0", "1:1.1", "1:1.3", "1:1.5", "1:1.7", "1:2.0", "1:2.5", "1:3.0", "1:3.5", "1:4.0", "1:5.0", "1:6.0",
  "1:8.0", "1:10", "1:20", "Limit",
] as const;

// --- test tone and GEQ band centres -------------------------------------------------------------

/** Test tone generator mode, `39 <mode> …`. */
export const TEST_TONE_MODES = ["Analog Input", "Pink Noise", "White Noise", "Sine Wave"] as const;

/**
 * The 31 ISO third-octave centres in Hz — the test tone's frequency list (`39 … <index>`) and the GEQ's
 * band labels. A centre frequency is never on the wire; the index is.
 */
export const THIRD_OCTAVE_HZ = [
  20, 25, 31.5, 40, 50, 63, 80, 100, 125, 160, 200, 250, 315, 400, 500, 630, 800, 1000, 1250, 1600, 2000, 2500,
  3150, 4000, 5000, 6300, 8000, 10000, 12500, 16000, 20000,
] as const;
