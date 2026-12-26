/**
 * PHONIC i2600 — the meter block carried by the `0x13` poll answer.
 *
 * Source: protocol/parameters.md, "Metering" `[verified]`.
 *
 * Levels are **not memory-mapped**: they arrive only in a poll answer, four channels per request.
 */

import { PAYLOAD_LENGTH } from "./frame.ts";

export const METER_WORDS_PER_ANSWER = 4;

/**
 * The eight metered channels, in the numbering the protocol itself uses — the poll selector is the
 * base channel index, and the `0x09` channel byte shares it.
 *
 * Every channel was pinned by feeding a signal to exactly that channel (0, 2, 4 on 2026-09-02; 3, 5,
 * 6, 7 in 2026-09-27_250…_260; 1 in 2026-09-27_296, with the signal moved to IN B). The `evidence`
 * field is what a UI has to be able to see, so it stays even though every entry now reads the same.
 */
export interface MeterChannel {
  readonly index: number;
  /** The label the manual and the tool use for this channel. */
  readonly label: string;
  readonly evidence: "verified" | "probable";
}

export const METER_CHANNELS: readonly MeterChannel[] = [
  { index: 0, label: "in 1", evidence: "verified" },
  { index: 1, label: "in 2", evidence: "verified" },
  { index: 2, label: "out 1", evidence: "verified" },
  { index: 3, label: "out 2", evidence: "verified" },
  { index: 4, label: "out 3", evidence: "verified" },
  { index: 5, label: "out 4", evidence: "verified" },
  { index: 6, label: "out 5", evidence: "verified" },
  { index: 7, label: "out 6", evidence: "verified" },
];

export function meterChannel(index: number): MeterChannel | undefined {
  return METER_CHANNELS[index];
}

/**
 * Four big-endian 16-bit words out of an 8-byte poll payload.
 *
 * Values above `0xff` are what settle this: eight independent bytes cannot explain `07 86`.
 */
export function meterWords(payload: Uint8Array): number[] {
  const words: number[] = [];
  for (let index = 0; index + 1 < payload.length && index + 1 < PAYLOAD_LENGTH; index += 2) {
    words.push(((payload[index] ?? 0) << 8) | (payload[index + 1] ?? 0));
  }
  return words;
}

/**
 * `raw = A · 10^(dB/20) + C` — the value is proportional to **amplitude**, not to dB. Measured over
 * four levels 6 dB apart: the count differences halve (2.006, 1.984), which rules out dB-linear.
 *
 * **`A` is a property of the measurement rig, not of the device**: it folds in the generator's
 * absolute output and the i2600's input sensitivity. That is why there is no default calibration in
 * this module and none may be shipped in a profile. What transfers is the law, and the fact that the
 * six output meters share one calibration. A device-referenced scale needs a capture with a known
 * absolute input voltage or one driven to the converter's clip point (open.md).
 */
export interface MeterCalibration {
  readonly a: number;
  readonly c: number;
}

/**
 * `null` means **no signal**, which is a state of its own and not a level: `raw = 0` with a negative
 * `C` would otherwise come out as a plausible-looking −37 dB. `null` is also returned when the value
 * sits at or below `C`, where the logarithm has nothing to say.
 */
export function meterRawToDb(raw: number, calibration: MeterCalibration): number | null {
  if (calibration.a === 0) throw new RangeError("a calibration with A = 0 describes no scale");
  if (raw <= 0) return null;
  const above = raw - calibration.c;
  if (above <= 0) return null;
  return 20 * Math.log10(above / calibration.a);
}

/** The inverse, for a test or a scale tick. Not rounded — the caller knows its quantization. */
export function meterDbToRaw(db: number, calibration: MeterCalibration): number {
  return calibration.a * 10 ** (db / 20) + calibration.c;
}
