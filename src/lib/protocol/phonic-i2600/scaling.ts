/**
 * PHONIC i2600 — raw ⇄ physical scaling for the parameters that have one.
 *
 * Source: protocol/parameters.md, "Bindings" `[verified]`.
 *
 * **Six parameters are in this file, and that is the whole point.** Roughly 400-450 parameter
 * instances exist on this device; six of them have a law derived from points measured across their
 * full range, and only those six are here. A law for anything else would be a guess presented as
 * fact — the gap is left visible instead of filled.
 *
 * The laws are affine and are written as such, not as opaque conversions, so a build-time test can
 * check their ends and the app can quantize generically. The **delay is the exception**, and it
 * is the interesting one: it is not a single affine law but a coarse/fine pair, and it is kept here
 * as a pair rather than flattened into one number — see `DELAY_COARSE`, `DELAY_FINE_MAX` and
 * `DELAY_FINE_MS`.
 *
 * Nothing here touches a frame or an address. Encoding lives in commands.ts, addresses in
 * memory-map.ts; this module only converts numbers.
 */

import type { AffineScaling, TableScaling } from "../scaling.ts";

export {
  type AffineScaling,
  type ScalingUnit,
  type TableScaling,
  isQuantized,
  physicalRange,
  physicalToRaw,
  rawToPhysical,
  rawToTableValue,
  tableValueToRaw,
} from "../scaling.ts";


/**
 * GEQ band gain, inputs A and B, all 15 bands.
 *
 * Five points, four of them predicted in writing before the capture was taken:
 *
 * | dB | raw | capture |
 * |---|---|---|
 * | −12.0 | 0 | 2026-09-03_06 |
 * | 0.0 | 24 | 2026-09-03_01 (read), 2026-09-03_07 (write) |
 * | +0.5 | 25 | 2026-09-03_02 |
 * | +3.0 | 30 | 2026-09-03_08 (band 2 — the law belongs to the parameter, not the address) |
 * | +12.0 | 48 | 2026-09-03_05 |
 *
 * The manual states `-12dB … +12dB` in `steps of 0.5 dB`, so the bytes agree with the manual here
 * rather than overriding it.
 */
export const GEQ_BAND_GAIN: AffineScaling = {
  factor: 2,
  offset: 24,
  rawMin: 0,
  rawMax: 48,
  step: 0.5,
  unit: "dB",
};

/**
 * Output gain, all six outputs.
 *
 * Four points across the whole range, no residual on any of them:
 *
 * | dB | raw | capture |
 * |---|---|---|
 * | −40.0 | 0 | 2026-09-03_13 |
 * | −15.0 | 250 | 2026-09-03_13 |
 * | −6.0 | 340 | 2026-09-03_10 |
 * | +15.0 | 550 | 2026-09-03_12 |
 *
 * **The range settles manual contradiction A1.** The menu tree states `-15 db … +15 dB`, the prose
 * `-40 dB to +15 dB`. The tool sends −40.0 dB without clamping, and a raw range of 0…550 at 0.1 dB
 * per count fits −40 … +15 exactly and fits no other pair of bounds.
 */
export const OUTPUT_GAIN: AffineScaling = {
  factor: 10,
  offset: 400,
  rawMin: 0,
  rawMax: 550,
  step: 0.1,
  unit: "dB",
};

/**
 * Input gain, inputs A and B — **the same law as the output gain**, on the same command `0x01`.
 *
 * This is not an analogy from the output: input A was driven to `+6.0 dB` and the tool sent
 * `raw 460 = 10·(6 + 40)` (2026-09-03_17, line 2874), and the connect burst read it back at
 * `0x0042` (2026-09-03_30). One command, one law, all eight channels.
 *
 * **The range is the same as the output's, and this comment used to say the opposite.** It carried
 * `rawMin: 250` on the manual's authority — the menu tree gives the input `-15 dB … +15 dB` — with a
 * note that the ends were `manual` because only one input point existed. Dragging input A's fader to
 * both stops on 2026-09-13 gives raw `0` at `-40.0 dB` (`_44`) and raw `550` at `+15.0 dB` (`_45`),
 * and input B stops at raw `0` too (`_46`). The menu tree is wrong about the input gain in exactly
 * the way A1 already caught it being wrong about the output gain.
 *
 * So `INPUT_GAIN` and `OUTPUT_GAIN` are now the same object in all six fields. They are kept as two
 * names because the *profile* binds them separately and a future device may split them again; nothing
 * here should be read as a claim that the device has two laws.
 */
export const INPUT_GAIN: AffineScaling = {
  factor: 10,
  offset: 400,
  rawMin: 0,
  rawMax: 550,
  step: 0.1,
  unit: "dB",
};

/**
 * PEQ band centre frequency, 16-bit big-endian, **raw in hertz**.
 *
 * Five points, and the last of them was chosen to be hostile to a ladder:
 *
 * | Hz | raw | capture |
 * |---|---|---|
 * | 20 | `00 14` | 2026-09-03_24 (documented minimum) |
 * | 1000 | `03 e8` | 2026-09-03_15 (read) |
 * | 1231 | `04 cf` | 2026-09-03_25 |
 * | 2000 | `07 d0` | 2026-09-03_19 |
 * | 20000 | `4e 20` | 2026-09-03_23 (documented maximum) |
 *
 * **The step is 1 Hz, and that took its own capture.** The first three accepted values were all
 * multiples of 1000, which is equally consistent with a step of 1, 10, 100 or 1000 — so `1231` was
 * typed specifically because no third-octave or sixth-octave ladder contains it. The tool kept it
 * and sent `04 cf`. There is no table under this parameter; the formula is the trivial one.
 */
export const PEQ_FREQUENCY: AffineScaling = {
  factor: 1,
  offset: 0,
  rawMin: 20,
  rawMax: 20000,
  step: 1,
  unit: "Hz",
};

/**
 * PEQ band Q, one byte.
 *
 * Three points including both documented ends, the outer two predicted before the capture:
 *
 * | Q | raw | capture |
 * |---|---|---|
 * | 0.30 | 0 | 2026-09-03_22 (documented minimum) |
 * | 1.00 | 7 | 2026-09-03_15 (read), 2026-09-03_19 (write) |
 * | 20.00 | 197 | 2026-09-03_21 (documented maximum) |
 *
 * `raw = 10·Q − 3` — a uniform 0.1 ladder starting at 0.30, with no coarsening at the top. That was
 * the open question: a Q control that steps 0.1 near 1 and 1.0 near 20 is the common design, and it
 * would have made this a table. It is not one.
 */
export const PEQ_Q: AffineScaling = {
  factor: 10,
  offset: -3,
  rawMin: 0,
  rawMax: 197,
  step: 0.1,
  unit: "Q",
};

/**
 * PEQ band gain — **the same law as the GEQ band gain**, `raw = 24 + 2·dB`.
 *
 * Two points on a PEQ band (`+6.0 dB` → 36, `−12.0 dB` → 0, both 2026-09-03_20) plus the five GEQ
 * points the law was built from. Shared deliberately rather than copied: the same command `0x05`
 * carries both, with the value in the same payload byte.
 *
 * **This settles manual contradiction A4.** The menu tree gives `±12 dB`, the prose claims `±15 dB`
 * for the shelving types. Typing `-15` into a band whose type was `HiSHF Q` — a shelving type, so
 * exactly the contested case — made the tool snap to `-12`, and `raw = 0` is the floor of the
 * encoding: `-15 dB` would need `raw = -6`. The menu tree is right.
 */
export const PEQ_BAND_GAIN: AffineScaling = GEQ_BAND_GAIN;

/**
 * Delay, coarse part — 16-bit big-endian milliseconds, `0…598`.
 *
 * The delay does **not** fit `AffineScaling` on its own, because the wire carries two fields with
 * two different units. This is the coarse one; `DELAY_FINE_MAX` and `DELAY_FINE_MS` are the other.
 * Keeping them apart is the honest shape — see `delayToRaw`.
 */
export const DELAY_COARSE: AffineScaling = {
  factor: 1,
  offset: 0,
  rawMin: 0,
  rawMax: 598,
  step: 1,
  unit: "ms",
};

/** Largest fine count the tool ever sent — observed at the range maximum (2026-09-03_28). */
export const DELAY_FINE_MAX = 48;

/**
 * Milliseconds per fine count, **as the original tool computes it**.
 *
 * The manual's own figure, and provably the tool's: `598` coarse with `48` fine is displayed as
 * `598.998`, and `598 + 48 × 0.0208 = 598.9984`. Had the tool used `1/48 ms` it would have shown
 * `599.000`.
 *
 * **The device's own constant is not observable from here**, and there is good reason to think it
 * differs: the fine field stops at exactly 48, which is one whole millisecond at `1/48 ms`
 * (20.8333 µs, one sample at 48 kHz) and an awkward 0.9984 ms at `0.0208`. That reading also
 * explains the manual's third figure — `599 ms` is the same device state computed with `1/48`.
 * See `DELAY_FINE_MS_CONTESTED` and manual inconsistency A2/A3.
 */
export const DELAY_FINE_MS = 0.0208;

/** The competing constant, kept in code so the choice above is visible rather than silent. */
export const DELAY_FINE_MS_CONTESTED = 1 / 48;

/** Largest delay the tool will send: `598 ms + 48 fine`. Displayed by the tool as `598.998 ms`. */
export function delayMaxMs(fineMs: number = DELAY_FINE_MS): number {
  return DELAY_COARSE.rawMax + DELAY_FINE_MAX * fineMs;
}

/** Milliseconds → the two wire fields. Refuses out of range, like `physicalToRaw`. */
export function delayToRaw(ms: number, fineMs: number = DELAY_FINE_MS): { coarse: number; fine: number } {
  if (!Number.isFinite(ms) || ms < 0 || ms > delayMaxMs(fineMs)) {
    throw new RangeError(`${ms} ms is outside 0…${delayMaxMs(fineMs)} ms`);
  }
  const coarse = Math.min(Math.floor(ms), DELAY_COARSE.rawMax);
  const fine = Math.round((ms - coarse) / fineMs);
  return fine > DELAY_FINE_MAX ? { coarse: coarse + 1, fine: 0 } : { coarse, fine };
}

/** The two wire fields → milliseconds. */
export function rawToDelayMs(coarse: number, fine: number, fineMs: number = DELAY_FINE_MS): number {
  return coarse + fine * fineMs;
}

/* ------------------------------------------------------------------------------------------------
 * Dynamics and crossover — 2026-09-06.
 *
 * Nine parameters bound in one session, all on output 1, all read back at output record 1 by the
 * closing connect (2026-09-06_32). The ranges below are the **PC software's**, measured with its
 * sliders; four of them contradict the manual and the manual's figure is carried in the doc comment
 * rather than silently dropped.
 * ---------------------------------------------------------------------------------------------- */

/**
 * Compressor threshold, one byte.
 *
 * | dBu | raw | capture |
 * |---|---|---|
 * | −10.0 | 20 | 2026-09-06_05 (software minimum) |
 * | −9.8 | 21 | 2026-09-06_06 (the quantization probe) |
 * | +16.0 | 150 | 2026-09-06_04, _14 (software maximum) |
 *
 * `raw = 5·(dBu + 14)`, 0.2 dB per count, no residual on any point.
 *
 * **`contested`:** the manual gives `+20.0dBu … -10.0dBu` [manual line 457]. The upper end was first
 * seen as a clamp on typed entry, which is not evidence — the same field mis-parsed a typed `3` as
 * `0.3` in 2026-09-06_13. It was re-taken with the slider (`_14`) and stopped at +16.0 dBu again.
 * Whether the device would accept raw 170 is untested and stays untested: finding out means sending
 * a frame nobody observed.
 */
export const COMP_THRESHOLD: AffineScaling = {
  factor: 5,
  offset: 70,
  rawMin: 20,
  rawMax: 150,
  step: 0.2,
  unit: "dBu",
};

/**
 * Compressor ratio, one byte — `ratio = raw + 1`, i.e. raw 0 is `1:1` and raw 31 is `32:1`.
 *
 * Three points with read labels: raw 0 = `1:1` (baseline), raw 7 = `8:1` (2026-09-06_08), raw 31 =
 * `32:1` (2026-09-06_07). The midpoint was taken **because** two ends fit a non-uniform ladder just
 * as well as a linear one — with it, the ladder reading is refuted and this stays a formula.
 *
 * The manual's `1:1 … 32:1` [manual line 457] agrees.
 */
export const COMP_RATIO: AffineScaling = {
  factor: 1,
  offset: -1,
  rawMin: 0,
  rawMax: 31,
  step: 1,
  unit: "ratio",
};

/**
 * Compressor knee, one byte — `raw = percent`, 0…100 (2026-09-06_15).
 *
 * The manual writes the ends as `Hard (00%)` … `Soft (100%)` [manual line 458]; the software shows
 * the percentage alone. Same numbers, so the two are labels of one scale, not a contradiction.
 */
export const COMP_KNEE: AffineScaling = {
  factor: 1,
  offset: 0,
  rawMin: 0,
  rawMax: 100,
  step: 1,
  unit: "%",
};

/**
 * Compressor release, one byte — `s = (raw + 1) / 10`, 30 steps.
 *
 * | s | raw | capture |
 * |---|---|---|
 * | 0.1 | 0 | 2026-09-06_16 (minimum) |
 * | 0.3 | 2 | 2026-09-06_13 |
 * | 0.5 | 4 | 2026-09-06_13 (starting value) |
 * | 3.0 | 29 | 2026-09-06_13 (maximum) |
 *
 * `0.1s … 3.0s` in the manual [line 458] — the one dynamics range in this session where the manual
 * and the software agree exactly.
 */
export const COMP_RELEASE: AffineScaling = {
  factor: 10,
  offset: -1,
  rawMin: 0,
  rawMax: 29,
  step: 0.1,
  unit: "s",
};

/**
 * Compressor attack — a **table**, not a formula, and the only one on this device so far.
 *
 * 30 rows, raw 0…29, enumerated step by step by the operator with the raw value of every step in the
 * frames alongside (2026-09-06_12). Three of the rows are measured independently: raw 0 = 5 ms
 * (`_10`), raw 19 = 50 ms and raw 29 = 200 ms (`_09`).
 *
 * The ladder is 1 ms up to 20, then 5, then 10, then 20 — which is why neither a linear nor a
 * log-uniform law fits: log-uniform from 5 to 200 over 29 counts predicts 56 ms at raw 19.
 *
 * Both ends match the manual's `5ms … 200ms` [line 458].
 */
export const COMP_ATTACK: TableScaling = {
  values: [
    5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 25, 30, 40, 50, 60, 70, 80, 90, 100,
    120, 140, 160, 180, 200,
  ],
  unit: "ms",
};

/**
 * Compressor makeup gain, one byte — `raw = 2·dB`, 0…+15 dB in 0.5 dB steps (2026-09-06_22).
 *
 * **The manual does not document this control at all.** The output menu lists only `Thr/Rto` and
 * `A/R/Kn`; makeup exists solely in the PC software, as the noise gate and the AGC do by the
 * manual's own admission. It was found by the operator, not by reading.
 *
 * `raw = 0` is a **sentinel**: the tool then shows the compressor as inactive, and the compressor
 * has no bypass control of its own (2026-09-06_23). That the *device* stops compressing there is not
 * established — what is `verified` is the tool's display.
 */
export const COMP_MAKEUP: AffineScaling = {
  factor: 2,
  offset: 0,
  rawMin: 0,
  rawMax: 30,
  step: 0.5,
  unit: "dB",
};

/**
 * Limiter amplitude, one byte — **the same law as the compressor threshold**, `raw = 5·(dB + 14)`.
 *
 * raw 0 = −14.0 dB and raw 150 = +16.0 dB (2026-09-06_17). Shared deliberately rather than copied:
 * the two parameters produced the same factor and the same offset from independent points.
 *
 * **`contested`:** the manual gives `-10.0 dB … +20.0dB (OFF)` [manual line 459]. Both ends differ by
 * exactly 4 dB while the span is 30 dB in both readings, so this looks like one shift rather than two
 * errors — an observation, not a resolution.
 *
 * The manual attaches an `OFF` sentinel to `+20.0`, a value the software cannot produce. Whether
 * `+16.0` carries that meaning is **not** established and is not assumed here.
 */
export const LIMITER_AMP: AffineScaling = {
  factor: 5,
  offset: 70,
  rawMin: 0,
  rawMax: 150,
  step: 0.2,
  unit: "dB",
};

/**
 * Limiter attack, one byte — `ms = raw + 1`, 100 steps.
 *
 * raw 0 = 1 ms (2026-09-06_19), raw 49 = 50 ms (`_20`, predicted before the capture), raw 99 =
 * 100 ms (`_18`).
 *
 * **It is not the compressor's ladder.** That was the prediction and it was refuted at the first
 * point: raw 99 lies outside the compressor table entirely. Two blocks with the same parameter name
 * and two different encodings.
 *
 * **`contested`:** the manual gives `5ms … 200ms` [line 459] against the software's 1…100 ms.
 */
export const LIMITER_ATTACK: AffineScaling = {
  factor: 1,
  offset: -1,
  rawMin: 0,
  rawMax: 99,
  step: 1,
  unit: "ms",
};

/**
 * Limiter release, one byte — `s = (raw + 1) / 50`, 100 steps.
 *
 * raw 0 = 0.02 s, raw 49 = 1.0 s, raw 99 = 2.0 s, all three held long enough to be read off the tool
 * (2026-09-06_21).
 *
 * **`contested`:** the manual gives `0.1s … 3.0s` [line 459] against the software's 0.02…2.0 s.
 */
export const LIMITER_RELEASE: AffineScaling = {
  factor: 50,
  offset: -1,
  rawMin: 0,
  rawMax: 99,
  step: 0.02,
  unit: "s",
};

/**
 * Crossover cutting frequency — 16-bit big-endian, **raw in hertz**, exactly as the PEQ centre
 * frequency is.
 *
 * One written point, 20 Hz → 1000 Hz on an output HPF (2026-09-06_26), plus the baseline image where
 * every HPF reads 20 and every LPF reads 20000. The ends `20 Hz … 20 kHz` are the manual's
 * [lines 470, 507] and are **not** probed — so the law is `verified` and the range is `manual`.
 */
export const CROSSOVER_FREQUENCY: AffineScaling = {
  factor: 1,
  offset: 0,
  rawMin: 20,
  rawMax: 20000,
  step: 1,
  unit: "Hz",
};

/**
 * Crossover custom-cell Q, one byte — `Q = 0.05·(raw + 1)`, i.e. `raw = 20·Q − 1`.
 *
 * Derived on 2026-09-08 from two independent drags on output 1's HPF at `Custom -24`, each of which
 * walked ~50 contiguous raw counts:
 *
 * | Q | raw | field | capture |
 * |---|---|---|---|
 * | 0.40 | 7 | both cells, baseline image | 2026-09-08_01 |
 * | 2.95 | 58 | cell 2, `0x19` payload byte 0 | 2026-09-08_09 |
 * | 3.00 | 59 | cell 1, `0x04` payload byte 5 | 2026-09-08_10 |
 *
 * **Two things make this `verified` rather than a two-point line.** The drags were contiguous — 51
 * consecutive raw values for cell 2, 52 for cell 1 — so the step is measured, not assumed. And the
 * law reproduces the manual's documented ends exactly without being fitted to them: `raw = 0` gives
 * `Q = 0.05` and `raw = 199` gives `Q = 10.00`, which is `[Q] 0.05 … 10.00` [Manual lines 492-494].
 * A law derived from the middle of the range that lands on both published ends is not a coincidence
 * one has to argue about.
 *
 * The two cells share this law and are written by **different commands** — cell 1 in the `0x04`
 * frame, cell 2 in the `0x19` frame that precedes it. See commands.ts.
 */
export const CROSSOVER_Q: AffineScaling = {
  factor: 20,
  offset: -1,
  rawMin: 0,
  rawMax: 199,
  step: 0.05,
  unit: "Q",
};

/**
 * Noise gate threshold — `raw = dBu + 80`, one count per dBu.
 *
 * Three measured points including both ends, from one drag across the whole scale
 * (2026-09-08_14, with the operator reading the tool at each stop):
 *
 * | dBu | raw |
 * |---|---|
 * | −80 | 0 |
 * | −43 | 37 |
 * | 0 | 80 |
 *
 * Matches the manual exactly: "**-80 dBu up to 0 dBu in steps of 1 dBu**" [Manual line 785].
 */
export const NOISE_GATE_THRESHOLD: AffineScaling = {
  factor: 1,
  offset: 80,
  rawMin: 0,
  rawMax: 80,
  step: 1,
  unit: "dBu",
};

/**
 * Noise gate attack — a **table**, 29 rows, raw 0…28.
 *
 * Walked rung by rung on 2026-09-21, one cursor-key press per step with the tool's display read off
 * after each: rungs 1…13 in `2026-09-21_04`, rungs 14…28 in `_05`. Raw 0 = `1 ms` comes from
 * `2026-09-08_18`, which recorded the minimum display before this run.
 *
 * **Four step segments**: 1 ms over raw 0-9, 5 ms over 10-11, 10 ms over 12-19, 100 ms over 20-28.
 * Neither linear nor log-uniform reaches this, which is why it is a table and not a formula — and
 * the table is simultaneously the constraint and the scaling. The raw maximum is
 * `values.length - 1` and is deliberately **not** written down a second time.
 *
 * Both ends match the manual's "**1 ms up to 1000 ms**" [Manual line 788], and the top rung is
 * corroborated twice: the drag to the stop in `2026-09-08_18` read raw 28 there, and the closing
 * connect of the tenth session read `+0x09` = `1c` back (`2026-09-21_06`).
 */
export const NOISE_GATE_ATTACK: TableScaling = {
  values: [
    1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 15, 20, 30, 40, 50, 60, 70, 80, 90, 100, 200, 300, 400, 500, 600,
    700, 800, 900, 1000,
  ],
  unit: "ms",
};

/**
 * Noise gate release — a **table**, 13 rows, raw 0…12.
 *
 * Walked the same way: rungs 1…3 in `2026-09-21_02`, rungs 4…12 in `_03`, with raw 0 = `10 ms` from
 * `2026-09-08_18`. Coarse below `100 ms`, then a uniform 100 ms grid — again no formula.
 *
 * `2026-09-21_02` is also where the walk method itself was established: nine presses moved the raw
 * value `0→1→2→3→2→1→0→1→2→3`, one count per press **in both directions**, which is what makes a
 * positional pairing of display readings to raw values legitimate.
 *
 * Both ends match the manual's "**10 ms up to 1000 ms**" [Manual line 794]; the top rung is
 * corroborated by the drag in `2026-09-08_18` and by `+0x08` = `0c` in `2026-09-21_06`.
 */
export const NOISE_GATE_RELEASE: TableScaling = {
  values: [10, 25, 50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 1000],
  unit: "ms",
};

/**
 * AGC compression threshold — `raw = dBu + 14`, one count per dBu.
 *
 * `verified` since 2026-09-08's sixth session: three points including both ends. Raw 0 = `-14 dBu`
 * dragged to the left stop (`_63`), raw 20 = `+ 6 dBu` read off the panel against the baseline image
 * (`_58`), raw 30 = `+16 dBu` at the right stop (`_16`, fourth session). The manual gives
 * "**-14 dBu up to +16 dBu**" [Manual line 848] and the bytes agree with it.
 *
 * Until the sixth session this rested on **one** point plus the manual's range, which fits a ladder
 * with 31 rungs just as well as a line. The middle point is what separates them.
 *
 * The same holds for the two thresholds below.
 */
export const AGC_CMP_THRESHOLD: AffineScaling = {
  factor: 1,
  offset: 14,
  rawMin: 0,
  rawMax: 30,
  step: 1,
  unit: "dBu",
};

/**
 * AGC expansion threshold — `raw = dBu + 54`. Three points, both ends: raw 0 = `-54 dBu`
 * (`2026-09-08_58`, dragged there again in `_65`), raw 24 = `-30 dBu` (`_62`), raw 50 = `-4 dBu`
 * (`_16`). Manual `−54 … −4` [line 850].
 */
export const AGC_EXP_THRESHOLD: AffineScaling = {
  factor: 1,
  offset: 54,
  rawMin: 0,
  rawMax: 50,
  step: 1,
  unit: "dBu",
};

/**
 * AGC hold threshold — `raw = dBu + 34`. Three points, both ends: raw 0 = `-34 dBu` (`2026-09-08_66`),
 * raw 5 = `-29 dBu` (`_58`), raw 49 = `+15 dBu` (`_16`). Manual `−34 … +15` [line 851].
 *
 * The left end took two captures to reach, and that is the interesting part. In `_64` the slider
 * refused to go below `-29 dBu` — see `AGC_THRESHOLD_CHAIN` below.
 */
export const AGC_HOLD_THRESHOLD: AffineScaling = {
  factor: 1,
  offset: 34,
  rawMin: 0,
  rawMax: 49,
  step: 1,
  unit: "dBu",
};

/**
 * **The three AGC thresholds constrain each other**: the original tool holds
 * `Exp Thr < Hold Thr < Cmp Thr`, strictly, and clamps whichever control is being moved exactly one
 * count inside its neighbour's current value.
 *
 * Four captures, each of which could have refuted the reading it tested (2026-09-08_64, `_66`, `_67`,
 * `_68`):
 *
 * | Control dragged | Neighbour | Stop |
 * |---|---|---|
 * | `Hold Thr` down | `Exp Thr` = `-30 dBu` | `-29 dBu` |
 * | `Hold Thr` down | `Exp Thr` = `-54 dBu` | `-34 dBu`, its own floor — no constraint in force |
 * | `Hold Thr` up | `Cmp Thr` = `-14 dBu` | `-15 dBu` |
 * | `Exp Thr` up | `Hold Thr` = `-15 dBu` | `-16 dBu` |
 *
 * The neighbours are **not** pushed along: the fourth row's segment holds nine frames and every one
 * is group `0x01`.
 *
 * **This describes the tool, not the device.** When clamped, the tool re-sends the *unchanged* raw
 * value (seven byte-identical frames in `_64` and in `_67`), so the device has never been offered a
 * violating value and nothing here says it would refuse one. That is why this is a documented
 * constant and not a validation the decoder applies — it would refuse frames the device may well
 * accept. Deciding the device side needs an injected frame; injection has never been armed on this
 * unit.
 *
 * The order is the array order: each entry must stay strictly below the next.
 */
export const AGC_THRESHOLD_CHAIN = ["Exp Thr", "Hold Thr", "Cmp Thr"] as const;

/**
 * AGC compression ratio — a **table**, and the exact reverse of the manual's list order.
 *
 * The manual prints `1:1, 2:1, 4:1, 8:1, 16:1` [Manual line 856]; the wire counts the other way.
 * Every rung was read against the tool's own label: raw 0 = `16:1` (2026-09-08_58), raw 1 = `8:1`
 * (`_59`), raw 2 = `4:1` (`_60`, again in `_62`), raw 3 = `2:1` (`_61`), raw 4 = `1:1` (`_16`). The
 * drag in `_59` walked raw 0…4 contiguously, so the ladder has no gaps.
 *
 * Values follow the `n:1` convention this device's compressor ratio already uses. H21 settled.
 */
export const AGC_CMP_RATIO: TableScaling = {
  values: [16, 8, 4, 2, 1],
  unit: "ratio",
};

/**
 * AGC expansion ratio — two values, both read, and deliberately **not** a `TableScaling`.
 *
 * The tool displays `1:1` at raw 0 (2026-09-08_58) and `1:2` at raw 1 (`_16`); the manual's range
 * `1:1 … 1:2` [line 855] holds nothing else, so the enumeration is complete. `1:2` is not an `n:1`
 * ratio, and writing it as the number `0.5` to fit the convention above would publish a reading the
 * tool never displayed. The labels are the evidence.
 */
export const AGC_EXP_RATIO_LABELS = ["1:1", "1:2"] as const;

/**
 * AGC compression time — a **table**, 53 rows, raw 0…52, in seconds as the tool displays them.
 *
 * Walked with the cursor keys on 2026-09-25 (eleventh session): rungs 1…13 in `2026-09-25_02`, 14…24
 * in `_03`, 25…34 in `_04`, 26…52 in `_06`; rungs 25…33 re-read freely in the other direction (`_05`)
 * and rungs 48…51 again (`_07`). Raw 0 = `0.014` also from `2026-09-08_58`, raw 17 = `0,032 sec` also
 * from `_69`, raw 52 = `6 s` also from the fourth session's drag to the stop; the closing connect read
 * the walk's last value, raw 48, back at `+0x0c` (`2026-09-25_10`).
 *
 * **No step rule survives.** 1 ms over raw 0-16, one 2 ms step, 4 ms to raw 25, an irregular stretch
 * (12, 4, 16, 12, 20 ms over raw 25-30) that reproduced exactly on a free reverse re-read, 16 ms, 32 ms,
 * 64 ms, then coarse steps up to `6 s`. Each prediction of the next step failed within four rungs, which
 * is the second table measured on this device, after the gate's attack.
 *
 * Raw 48 displays **`3,070`**, read twice (`_06`, `_07`) — the value is the tool's display, not a
 * rounding by this module. Whether the device runs 3.070 s or 3.072 s is `unknown`: between `2,048`
 * and `4,096` a typo in the tool's label table is as plausible as a genuine value, and nothing on this
 * rig reads the device's time constant except through that label.
 */
export const AGC_CMP_TIME: TableScaling = {
  values: [
    0.014, 0.015, 0.016, 0.017, 0.018, 0.019, 0.02, 0.021, 0.022, 0.023, 0.024, 0.025, 0.026, 0.027,
    0.028, 0.029, 0.03, 0.032, 0.036, 0.04, 0.044, 0.048, 0.052, 0.056, 0.06, 0.064, 0.076, 0.08, 0.096,
    0.108, 0.128, 0.144, 0.16, 0.176, 0.192, 0.208, 0.224, 0.24, 0.256, 0.288, 0.32, 0.352, 0.384, 0.448,
    0.512, 0.768, 1.024, 2.048, 3.07, 3.5, 4.096, 5, 6,
  ],
  unit: "s",
};

/**
 * AGC expansion time — a **table**, 53 rows, raw 0…52, in seconds as the tool displays them.
 *
 * Rungs 1…13 walked by hand in `2026-09-25_08`; the whole ladder, raw 1…52, logged by the operator's
 * display watcher (`WM_GETTEXT` on the control, see the bench sheet) in `2026-09-25_09` and **paired to
 * the frames by timestamp** — every display 81-116 ms after the `0x1f` group-`0x01` frame that caused
 * it — with rungs 14, 15, 18-22, 24 and 26 logged a second time in the same capture. Raw 0 = `0.057`
 * also from `2026-09-08_58`, raw 52 = `14.4 s` also the manual's maximum and the fourth session's stop;
 * the closing connect read raw 52 back at `+0x0b` (`2026-09-25_10`).
 *
 * Grids of 3 ms, 75 ms, 150 ms, 300 ms, 1.2 s and 2.4 s, broken by an irregular stretch at raw 6-15
 * (reproduced by the hand walk and the watcher independently) and a lone 150 ms step into raw 30.
 * Not the compression ladder scaled: the two share no ratio at either end.
 */
export const AGC_EXP_TIME: TableScaling = {
  values: [
    0.057, 0.06, 0.063, 0.066, 0.069, 0.072, 0.075, 0.111, 0.12, 0.132, 0.141, 0.15, 0.186, 0.204, 0.225,
    0.3, 0.375, 0.45, 0.525, 0.6, 0.675, 0.75, 0.825, 0.9, 0.975, 1.05, 1.125, 1.2, 1.275, 1.35, 1.5,
    1.575, 1.65, 1.725, 1.8, 1.95, 2.1, 2.25, 2.4, 2.7, 3, 3.3, 3.6, 3.9, 4.2, 4.5, 4.8, 6, 7.2, 8.4, 9.6,
    12, 14.4,
  ],
  unit: "s",
};

/* ------------------------------------------------------------------------------------------------
 * Feedback eliminator and sub-harmonics — 2026-09-08, fifth session.
 *
 * The FBK/SUB alternative group, both members. Seven parameters bound from writes and read back by
 * three closing connects (2026-09-08_38, `_44`, `_52`). Two of the laws below are identities and are
 * still written out declaratively, because "raw = the number shown" is a claim that can be wrong —
 * and one of the three is: the sensitivity is off by one.
 * ---------------------------------------------------------------------------------------------- */

/**
 * Sub-harmonics mix, one byte — `0x38` payload offset 10, read at input record `+0x63`.
 *
 * `raw = mix in percent`. Identity, and measured as one: a single slow drag across the slider
 * produced 84 of the 101 counts with both ends included (2026-09-08_34), and a second capture ended
 * at raw `0x2f` while the tool's numeric field read `47` (`_37`).
 *
 * The seventeen counts the drag skipped are the mouse, not the device — a drag emits one frame per
 * intermediate value and drops some when moved fast, so the law is an affine range and deliberately
 * not a table of the values that happened to appear.
 */
export const SUB_HARMONICS_MIX: AffineScaling = {
  factor: 1,
  offset: 0,
  rawMin: 0,
  rawMax: 100,
  step: 1,
  unit: "%",
};

/**
 * Feedback eliminator sensitivity, one byte per preset — `0x37` payload offsets 8…11, read at
 * `0x0034`…`0x0037`.
 *
 * **`raw = displayed − 1`.** The manual gives the range as thresholds `1 … 10` [Manual p. 17] and
 * says nothing about the encoding; the wire counts `0 … 9`. Seven pairs across the full range,
 * both ends included, from two captures:
 *
 * | displayed | 1 | 3 | 5 | 7 | 8 | 9 | 10 |
 * |-----------|---|---|---|---|---|---|----|
 * | raw       | 0 | 2 | 4 | 6 | 7 | 8 | 9  |
 *
 * A profile that took the manual's `1 … 10` as the raw domain would be wrong by one at every value
 * (2026-09-08_47, `_48`, `_49`).
 */
export const FEEDBACK_SENSITIVITY: AffineScaling = {
  factor: 1,
  offset: -1,
  rawMin: 0,
  rawMax: 9,
  step: 1,
  unit: "index",
};

/**
 * `FIX Notch Filter` — how many of the seven notches the hunt may fix, `0x33` payload offset 8,
 * read at input record `+0x48`.
 *
 * `raw = the number shown`, all seven entries of the dropdown observed with both ends
 * (2026-09-08_40). Kept as a raw maximum rather than an affine law because it is a count, not a
 * measurement: there is no unit to convert to and nothing to quantize.
 */
export const FEEDBACK_NOTCH_FIX_MAX = 6;

/**
 * `Lift After` — the delay before the eliminator lifts its live notches, `0x33` payload offset 11,
 * read at input record `+0x4b`.
 *
 * A **table**, not a formula, and the table is simultaneously the constraint and
 * the scaling. The steps run 5, 10, 20, 20, 20, 60, 60, 60, 60, 300, 600, 600, 600, 600 seconds; no
 * line fits and none should be looked for. The manual gives only the two ends, `5sec` … `60min`
 * [Manual p. 7], and never enumerates the rungs — they come from the tool's dropdown, read off in
 * list order, with the raw values from the wire (2026-09-08_42).
 */
export const FEEDBACK_LIFT_AFTER: TableScaling = {
  values: [5, 10, 20, 40, 60, 120, 180, 240, 300, 600, 1200, 1800, 2400, 3000, 3600],
  unit: "s",
};

/**
 * Tone generator frequency — a **table**, and the same fifteen centres the graphic equalizer uses.
 *
 * `0x2a` payload offset 6, read at `0x027b`, raw = the 0-based index into the list the tool's
 * dropdown shows. Three points, each read against the tool's own display: raw 14 = `16kHz`
 * (2026-09-13_12), raw 13 = `10kHz` (`_13`), and raw 8 = `1.0kHz` — the last from the **baseline**,
 * where the byte held `08` on a device nobody had ever set a tone generator on while the dialog
 * displayed `1.0kHz` (`_15`).
 *
 * A table rather than a formula, for the reason every ISO ladder is one: the
 * printed values (`25`, `40`, `63`, `100`, …) are rounded decade steps, not a geometric sequence
 * anything computes exactly. The tool's labels are the evidence and they are transcribed as the
 * tool writes them — `1.0kHz` is 1000 Hz here because the unit is Hz, not because the label says so.
 *
 * That this list **is** the GEQ band ladder is a fact about the device, not a convenience: the
 * generator and the equalizer run on one set of centres. It belongs in a catalogue shared between
 * blocks rather than being written twice.
 */
export const TONE_GENERATOR_FREQUENCY: TableScaling = {
  values: [25, 40, 63, 100, 160, 250, 400, 630, 1000, 1600, 2500, 4000, 6300, 10000, 16000],
  unit: "Hz",
};

/**
 * Tone generator level — `0x2a` payload offset 7, read at `0x027c`.
 *
 * `verified`: **both ends measured and every count between them observed.** Walking the field's right
 * button to its stop emitted raw `1`…`30` gapless with the display ending at `0 dB`
 * (2026-09-13_40), the descending run gave `29`…`0` (`_41`), and at raw `0` the control sends nothing
 * at all (`_39`) — which is what fixes the lower end as a stop rather than as the lowest value anyone
 * happened to set.
 *
 * **`rawMax` was 60 until 2026-09-13 and that was wrong.** It was a placeholder standing for a
 * symmetric `±30 dB`, written while only two adjacent points existed. The generator attenuates and
 * never amplifies: `-30.0 … 0.0 dB`.
 */
export const TONE_GENERATOR_LEVEL: AffineScaling = {
  factor: 1,
  offset: 30,
  rawMin: 0,
  rawMax: 30,
  step: 1,
  unit: "dB",
};

/**
 * Input source — `input record +0x00`, written only by the bulk download (`0x18`).
 *
 * All four values observed, each from its own wizard load: `0` Analog (every capture before
 * 2026-09-13), `1` Digital AES/EBU (`_05`), `2` Pink Noise Generator (`_09`), `3` Tone Generator
 * (`_10`, read back in `_15`). The labels are the dialog's own spelling.
 */
export const INPUT_SOURCE_LABELS = [
  "Analog",
  "Digital AES/EBU",
  "Pink Noise Generator",
  "Tone Generator",
] as const;

/**
 * Input mode — `0x0279`, device-global, written only by the bulk download (`0x18`).
 *
 * `0` = `Dual Mono`, `1` = `Stereo` (2026-09-13_04, `_10`, read back in `_15` and `_17`). In
 * `Stereo` the *tool* writes both input channels for every input-side parameter — see
 * protocol/parameters.md. That is a fact about the tool's behaviour, not a
 * field of any frame, so nothing here encodes it.
 */
export const INPUT_MODE_LABELS = ["Dual Mono", "Stereo"] as const;
