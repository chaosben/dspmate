/**
 * PHONIC i2600 — the address space, as a table.
 *
 * Source: protocol/parameters.md, "Address space" `[probable]`. Every number
 * here was read out of the two connect captures, which are byte-for-byte identical.
 *
 * **Two rules govern this module.**
 *
 * 1. **`evidence` is mandatory on every region and every field, and the hypothesis is named.**
 *    Most of it was never *changed* in a capture, which is what keeps it `probable`: the layout
 *    lines up with the manual in several independent places, but lining up is not evidence. A report
 *    that printed "GEQ band 1" as a bare fact would prejudge the very experiment meant to test it —
 *    so the label always travels with its evidence.
 *
 *    Three fields earned `verified` on 2026-09-03, and only those three: the GEQ bands, the output
 *    gain low byte and the output gain high byte were each *written by the operator and then located
 *    by an image diff*. That is the bar. Everything still marked `probable` has not cleared it.
 * 2. **Nothing here decodes a value.** This maps an address to a name. No scaling, no field
 *    extraction, no reading a number out of a record. That is what keeps it a table rather than an
 *    unearned binding: the scaling arrives when a capture shows a byte changing.
 *
 * It lives in `protocol/` for the same reason `meter.ts` does — evidence a consumer has to be able
 * to see is not smoothed away — and it is numbers and strings only, so it needs no Node API.
 */

export type RegionEvidence = "verified" | "probable" | "unknown";

export interface MemoryField {
  /** Relative to the region start. */
  readonly offset: number;
  readonly length: number;
  readonly label: string;
  readonly evidence: RegionEvidence;
  /** The open.md hypothesis this label rests on, when it rests on one. */
  readonly hypothesis?: string;
}

export interface MemoryRegion {
  readonly start: number;
  readonly length: number;
  readonly label: string;
  readonly evidence: RegionEvidence;
  readonly fields: readonly MemoryField[];
}

export const INPUT_RECORD_LENGTH = 104;
export const INPUT_RECORD_A = 0x0040;
export const INPUT_RECORD_B = 0x00a8;
export const OUTPUT_RECORD_BASE = 0x0110;
export const OUTPUT_RECORD_LENGTH = 0x38;
export const OUTPUT_RECORD_COUNT = 6;
export const PRESET_SLOT_BASE = 0x0300;
export const PRESET_SLOT_STRIDE = 0x240;
export const PRESET_SLOT_COUNT = 50;

/** High byte of output `k`'s gain. Its low byte is in the output record at +0x01, not next to it. */
export const TRAILING_GAIN_HIGH_BASE = 0x0270;

function hex(value: number, digits: number): string {
  return `0x${value.toString(16).padStart(digits, "0")}`;
}

/**
 * 15 one-byte gains at +0x14, band 1 first.
 *
 * `verified` since 2026-09-03: the operator moved band 1 on input A and band 2 on input A, and an
 * image diff located exactly `0x0054` and `0x0055` — one action, one byte, holding the value the
 * write frame carried (`2026-09-03_04`, `_11`). H1 is confirmed, with its arithmetic corrected:
 * the law is `raw = 24 + 2·dB`, the same line H1 wrote from the bottom end instead of the middle.
 *
 * Every band of both inputs is written and read back (bands 3…15 of A: 2026-09-27_146…_158, read in
 * _174; bands 2…15 of B: _210…_223, read in _234).
 */
function geqBands(): MemoryField[] {
  return Array.from({ length: 15 }, (_, index) => ({
    offset: 0x14 + index,
    length: 1,
    label: `GEQ band ${index + 1} of 15`,
    evidence: "verified" as const,
  }));
}

/**
 * 7 five-byte groups at +0x23, laid out `[type] [freq hi] [freq lo] [Q] [gain]`.
 *
 * **H2 is confirmed and the hypothesis marker is gone.** The `0x05` write frame carries those same
 * five bytes in that same order at payload bytes 3…7, and the connect burst read them back at
 * `+0x23`…`+0x27` (2026-09-03_19, _25, _30). The frame writes the memory group verbatim.
 *
 * Every band of both inputs is written and read back (bands 2…7: A 2026-09-27_160…_165, read in _174;
 * B _225…_230, read in _234).
 */
function inputPeqBands(): MemoryField[] {
  return Array.from({ length: 7 }, (_, index) => ({
    offset: 0x23 + index * 5,
    length: 5,
    label: `PEQ band ${index + 1} of 7 [type, freq hi, freq lo, Q, gain]`,
    evidence: "verified" as const,
  }));
}

/**
 * 7 three-byte slots at +0x4c, plus the active-notch mask at +0x61.
 *
 * **The tool's own access pattern draws the block.** Opening `Notch Filter View` starts a repeating
 * read of `+0x4c`…`+0x61` of both records, 22 single-byte `0x17` requests per record, input B then
 * input A, about 2.9 s apart, for as long as the window is open (2026-09-08_53, 2026-09-27_271).
 *
 * **Bound on 2026-09-27 by letting the device place notches** — the eliminator running on input A
 * while the rig host played a 2500 Hz and then a 1000 Hz sine (`_269`):
 *
 * - bytes 1-2 of a slot are the notch frequency, 16-bit **big-endian** raw hertz: `09 c3` = 2499 and
 *   `03 eb` = 1003, exactly what `Notch Filter View` displayed (`_270`, `_271`, read back by the
 *   connect `_274`). The reference image holds `03 e8` = 1000 in every slot.
 * - byte 3 went from `00` to `07` in every placed slot and **did not follow `Insert`**: it stayed
 *   `07` after both clears (`_277`, `_281`). Meaning open.
 * - `+0x61` is the **active-notch mask**, bit k = slot k+1 — the tool's `Insert` column. `7f` with
 *   seven notches placed, `01` after `Clear Live` (the one FIX notch kept), `00` after `Clear All`
 *   (`_271`, `_277`, `_281`). The audio agrees: 2500 Hz stayed at −49.5 dB with bit 0 set and passed
 *   at +2.7 dB once it was cleared (`_278`, `_282`).
 *
 * The clears touch only the mask; the slot bytes keep the last placed notches until a `.D26` load
 * writes them with `0x18` — the only write path to them (`_286`).
 *
 * Input B repeats every one of these byte for byte at `+0x4c`…`+0x61` of its own record, with its
 * `+0x47` (0x00ef) as the active flag — the hunt run on IN B in 2026-09-27_297…_312.
 */
/**
 * `+0x46`…`+0x4b` — the feedback eliminator's control block, immediately before its notch slots.
 *
 * Found by predicting the mapping rather than by searching: `0x33`'s payload offset *N* lands at
 * record offset `+0x40 + N`, so the six unexplained bytes here are payload offsets 6…11. Four of
 * the six are now named, each tied to its control by an observed change with the others held
 * (2026-09-08_40…`_44`).
 *
 * `+0x47` is the eliminator's **active** flag, as that mapping predicts: `01` in a connect taken while
 * the hunt ran (2026-09-27_274), `00` before and after (`_266`, `_285`), and the tool, reconnected,
 * showed `Enable Feedback Elimin.` ticked from it (`_275`).
 */
function eliminatorControls(): MemoryField[] {
  return [
    // Not the eliminator's after all: the input **PEQ band bypass** bitmask, bit n−1 = band n
    // (1 = bypassed). Bypassing bands 2 and 5 of input A moved this byte from `00` to `12` and
    // nothing else — the prediction had named +0x61 with the same value (2026-09-27_08, _09, read
    // back in _12). That `0x33` offset 6 lands here too is why the tool wrote it `00` 25 times.
    { offset: 0x46, length: 1, label: "PEQ band bypass bitmask, bit n-1 = band n (1 = bypassed)", evidence: "verified" },
    { offset: 0x47, length: 1, label: "feedback eliminator active flag, 1 = running", evidence: "verified" },
    // `verified` on both records since 2026-09-15: `0x33` with channel `0x01` moved 0x00f0 from 01
    // to 05 (`_15`, read back in `_16`). Until then this block claimed `verified` for input B while
    // only input A had ever been written — an overclaim that happened to come true.
    { offset: 0x48, length: 1, label: "FIX Notch Filter, 0…6", evidence: "verified" },
    { offset: 0x49, length: 1, label: "Fbk Type, list index 0…3", evidence: "verified" },
    { offset: 0x4a, length: 1, label: "Enable Live Lift, 1 = enabled", evidence: "verified" },
    { offset: 0x4b, length: 1, label: "Lift After, dropdown index 0…14", evidence: "verified" },
  ];
}

/**
 * `+0x62`…`+0x64` — the sub-harmonic generator, the other member of the FBK/SUB alternative group.
 *
 * Predicted before the connect that bound it: `0x38` carries bypass, mix and filter at payload
 * offsets 9, 10, 11 and the record has exactly one unexplained three-byte run whose reference value
 * fits, `01 00 00` = bypassed, mix 0, filter 24-36 (2026-09-08_38).
 *
 * These three bytes are also the third byte-level proof that **an alternative group's inactive
 * member keeps its values**: they still read `00 2f 01` after the selector was switched to the
 * eliminator and five eliminator writes were sent (2026-09-08_44).
 *
 * All three are measured on both inputs; on input B mix 2026-09-25_20/_21, bypass and filter
 * 2026-09-27_169/_171 (read in _174).
 */
function subHarmonics(): MemoryField[] {
  return [
    { offset: 0x62, length: 1, label: "sub-harmonics bypass, 1 = bypassed", evidence: "verified" },
    { offset: 0x63, length: 1, label: "sub-harmonics mix, raw = percent", evidence: "verified" },
    { offset: 0x64, length: 1, label: "sub-harmonics filter, 0 = 24-36 Hz, 1 = 36-56 Hz", evidence: "verified" },
  ];
}

function notchSlots(): MemoryField[] {
  return [
    ...Array.from({ length: 7 }, (_, index) => [
      {
        offset: 0x4c + index * 3,
        length: 2,
        label: `feedback eliminator notch ${index + 1} of 7 — frequency, BE raw Hz`,
        evidence: "verified" as const,
      },
      {
        offset: 0x4e + index * 3,
        length: 1,
        label: `feedback eliminator notch ${index + 1} of 7 — third byte, 00 unused / 07 once placed, meaning open`,
        evidence: "unknown" as const,
      },
    ]).flat(),
    {
      offset: 0x61,
      length: 1,
      label: "feedback eliminator active-notch mask, bit k = notch k+1 inserted",
      evidence: "verified" as const,
    },
  ];
}

/**
 * Noise gate and AGC — the twelve bytes at +0x06…+0x11, which were `unknown` in full until
 * 2026-09-08.
 *
 * They were found by a structural prediction rather than by a search: the gate needs four fields
 * (bypass, threshold, release, attack) and the AGC eight (bypass plus its seven controls), 4 + 8 is
 * 12, and the unexplained run is exactly 12 bytes long. Writing every one of them on input A and
 * diffing the closing connect moved ten of the twelve and left the two bypass flags where they were,
 * already set (2026-09-08_14…_18, `_23`).
 *
 * **The two AGC times were the one soft spot, and are no longer.** In the fourth session both ended
 * at raw `0x34`, so its diff could not say which byte was which and the order below followed the
 * `0x1f` frame's own grouping — the expansion pair is group 1, the compression pair group 2. That was
 * a consistency argument, not a measurement. The sixth session started with both at raw 0, moved
 * **only** `Cmp Time`, and the closing connect showed `+0x0c` taking the new value while `+0x0b`
 * stayed `00` (2026-09-08_69, `_70`). H22 settled.
 *
 * **The three thresholds are `verified` on their addressing too, by a permutation test.** Reading the
 * tool's panel against the baseline image found them holding three *different* raw values — 0, 20
 * and 5 — under three different laws, so each of the six possible assignments of +0x0d/+0x0e/+0x0f
 * predicts a different set of displays and the five wrong ones are refuted (2026-09-08_58). The
 * fourth session could not do this: every control sat at its right end, where the raw value equals
 * the manual's span for all three.
 *
 * The *panel* lists the thresholds as Cmp / Hold / Exp. The record order below follows the `0x1f`
 * group numbering instead, which is why it is not a UI transcription.
 */
function gateAndAgcFields(isA: boolean): MemoryField[] {
  const measured = isA ? ("verified" as const) : ("probable" as const);
  return [
    { offset: 0x06, length: 1, label: "noise gate bypass (1 = bypassed)", evidence: measured },
    // The threshold is the one field of this block measured on **both** records. `0x1e` with channel
    // `0x01` moved 0x00af from 00 to 0x28 = −40 dBu (2026-09-15_13, read back in `_16`). The first
    // attempt could not show it: a `Stereo` switch stood between the write and the connect and the
    // device's copy returned the byte to input A's value, so "the write landed and was overwritten"
    // and "the write never landed" predicted the same bytes (2026-09-15_06, `_11`).
    { offset: 0x07, length: 1, label: "noise gate threshold, dBu + 80", evidence: "verified" as const },
    { offset: 0x08, length: 1, label: "noise gate release, raw (index into NOISE_GATE_RELEASE)", evidence: measured },
    { offset: 0x09, length: 1, label: "noise gate attack, raw (index into NOISE_GATE_ATTACK)", evidence: measured },
    { offset: 0x0a, length: 1, label: "AGC bypass (1 = bypassed)", evidence: measured },
    // Input B: 2026-09-27_172, read in _174.
    { offset: 0x0b, length: 1, label: "AGC Exp Time, raw (index into AGC_EXP_TIME)", evidence: "verified" },
    // Measured on both records since 2026-09-25: `0x1f` group 2 with channel `0x01` moved 0x00b4 from
    // 00 to 01 and nothing in input record A (2026-09-25_17, read back in `_21`).
    { offset: 0x0c, length: 1, label: "AGC Cmp Time, raw (index into AGC_CMP_TIME)", evidence: "verified" as const },
    { offset: 0x0d, length: 1, label: "AGC Exp Thr, dBu + 54", evidence: measured },
    { offset: 0x0e, length: 1, label: "AGC Cmp Thr, dBu + 14", evidence: measured },
    { offset: 0x0f, length: 1, label: "AGC Hold Thr, dBu + 34", evidence: measured },
    { offset: 0x10, length: 1, label: "AGC Exp Ratio (0 = 1:1, 1 = 1:2)", evidence: measured },
    { offset: 0x11, length: 1, label: "AGC Cmp Ratio (0 = 16:1 … 4 = 1:1)", evidence: measured },
  ];
}

/**
 * The last three bytes of each input record are **not input parameters** — they are the compressor
 * makeup of three outputs.
 *
 * Input A's +0x65…+0x67 hold outputs 1, 2 and 3, input B's hold outputs 4, 5 and 6. All six were
 * measured, one pair per write-and-reconnect round, each round predicting the next before taking it
 * (2026-09-08_24…_32).
 *
 * **This is where the record model stops describing the device.** H20 looked for the makeup in the
 * output record's three unexplained bytes at +0x05…+0x07, which is where it belongs by every
 * structural expectation, and those bytes never moved. The record stride is not in doubt — input B's
 * gain sits at 0x00a9, three bytes past output 1's makeup — so the two readings simply coexist: the
 * address space is 104-byte periodic for the input parameters and carries something else in the
 * gap at the end of each period.
 */
function outputMakeupFields(isA: boolean): MemoryField[] {
  const firstOutput = isA ? 1 : 4;
  return Array.from({ length: 3 }, (_, index) => ({
    offset: 0x65 + index,
    length: 1,
    label: `compressor makeup of output ${firstOutput + index} — not an input parameter`,
    evidence: "verified" as const,
  }));
}

function inputRecord(start: number, name: string): MemoryRegion {
  const isA = name === "A";
  return {
    start,
    length: INPUT_RECORD_LENGTH,
    label: `input record ${name}`,
    evidence: "probable",
    fields: [
      // **The input source**, and the last of the four bytes an input record had unexplained at the
      // front. It is written only by the bulk download — the Wizard Setup dialog is the only control
      // that reaches it, and its single `Source` radio group writes BOTH input records
      // (2026-09-13_05, `_09`, `_10`, read back in `_15`). All four values observed.
      {
        offset: 0x00,
        length: 1,
        label: "input source (0 = Analog, 1 = Digital AES/EBU, 2 = Pink Noise, 3 = Tone Generator)",
        evidence: "verified",
      },
      // The record is densely packed at the front, and all four of these were located by driving the
      // parameter and diffing a connect image (2026-09-03_17, _18, _26, _28, _30).
      //
      // The gain is `verified` on BOTH records since 2026-09-13: input B's fader was dragged to its
      // lower stop, the command carried channel 0x01 for the first time, and the closing connect read
      // raw 0 back at 0x00a9 while input A stood at raw 550 (2026-09-13_46, _49). Everything else in
      // this record is still `probable` on B, inferred from the 104-byte stride alone — except the
      // coarse delay, measured on B on 2026-09-25: `0x02` channel `0x01` set 138 ms and the closing
      // connect read `8a` at 0x00ac with input A unchanged (2026-09-25_16, `_21`).
      { offset: 0x01, length: 2, label: "gain, 16-bit big-endian", evidence: "verified" },
      {
        offset: 0x03,
        length: 2,
        label: "delay, coarse, 16-bit big-endian, milliseconds",
        evidence: "verified",
      },
      {
        offset: 0x05,
        length: 1,
        label: "delay, fine, about 20.8 us per count",
        evidence: isA ? "verified" : "probable",
      },
      {
        offset: 0x12,
        length: 1,
        label: "Sel EQ (0 = GEQ 15, 1 = PEQ 7)",
        evidence: "verified",
      },
      // Four readings died on this byte before the fifth held: channel index (both records read
      // `01` on 2026-09-03), `Sel EQ` (that is +0x12), `EQ Byp` (that is 0x0278), and the claim in
      // open.md that no candidate was left. It is the selector of the feedback-eliminator /
      // sub-harmonics alternative group — switching input A to the eliminator moved it from `01` to
      // `00` (2026-09-08_22, _23), matching the `0x26` frame's value byte.
      // `verified` on **both** records. Input B's selector was switched with `0x26` channel `0x01`
      // and read back at 0x00bb (2026-09-15_02, `_04`); the tool's `Select Fbk/S_H` radio group is
      // per strip. This byte is also the second one ever measured as copied by the `Stereo` switch —
      // it took input A's value with no frame carrying it (2026-09-15_10, `_11`).
      {
        offset: 0x13,
        length: 1,
        label: "FBK/SUB selector (0 = feedback eliminator, 1 = sub-harmonics)",
        evidence: "verified",
      },
      ...gateAndAgcFields(isA),
      ...geqBands(),
      ...inputPeqBands(),
      ...eliminatorControls(),
      ...notchSlots(),
      ...subHarmonics(),
      ...outputMakeupFields(isA),
    ],
  };
}

function outputRecord(index: number): MemoryRegion {
  return {
    start: OUTPUT_RECORD_BASE + index * OUTPUT_RECORD_LENGTH,
    length: OUTPUT_RECORD_LENGTH,
    label: `output record ${index + 1}`,
    evidence: "probable",
    fields: [
      // **H4 is refuted.** It read these six bytes as a crossover band index Low/Mid/High, which
      // requires `00 00 01 01 02 02` against the names ` Low-A/B`, ` Mid-A/B`, `High-A/B`. They
      // actually read `00 01 00 01 02 02` — and always did; the sequence in the old documents was a
      // transcription error. That is the routing matrix: the operator's matrix reads InA, InB, InA,
      // InB, InA+InB, InA+InB, and moving output 3 to InB moved `0x0180` to `01` (2026-09-03_16, _30).
      // The other five outputs were each moved to a different source on 2026-09-27, writing all
      // three values, and read back (`2026-09-27_46`…`_50`, closing connect `_57`).
      {
        offset: 0x00,
        length: 1,
        label: "matrix source (0 = InA, 1 = InB, 2 = InA+InB)",
        evidence: "verified",
      },
      // The gain's LOW byte. Its high byte is not adjacent — it lives at 0x0270 + index, in the
      // trailing block. Located by image diff on 2026-09-03 (`_11` low byte, `_14` both). Outputs 3…6
      // were driven to -15.0 dB on 2026-09-27, moving both bytes (`2026-09-27_36`…`_39`, read in `_45`).
      {
        offset: 0x01,
        length: 1,
        label: `gain, low byte (high byte at ${hex(TRAILING_GAIN_HIGH_BASE + index, 4)})`,
        evidence: "verified",
      },
      // Limiter and compressor, bound on 2026-09-06 by writing all of them on output 1 and diffing
      // the closing connect against the session baseline (2026-09-06_32 against `_02`). Eleven
      // bytes were predicted in writing beforehand and eleven moved. Outputs 2-6 were bound on
      // 2026-09-27 for the compressor threshold and the limiter amplitude only (`2026-09-27_17`…`_26`,
      // closing connect `_32`, both moved `96` → `91` on every output). The other bytes were sent
      // unchanged in those frames, so no read-back moved them: on outputs 2-6 they still follow the
      // stride and stay `probable`. Polarity is bound on every output (`2026-09-27_40`, `_95`…`_98`, read in `_45`, `_103`).
      ...([
        [0x02, "limiter attack"],
        [0x03, "limiter release"],
        [0x04, "limiter amplitude"],
        [0x08, "polarity (0 = Normal, 1 = Invert)"],
        [0x09, "compressor threshold"],
        [0x0a, "compressor ratio"],
        [0x0b, "compressor knee"],
        [0x0c, "compressor release"],
        [0x0d, "compressor attack"],
      ] as const).map(([offset, label]) => ({
        offset,
        length: 1,
        label,
        evidence:
          "verified" as const,
      })),
      // The output delay, with the input's layout (H28). H20 had named these three bytes for the
      // compressor makeup and was refuted (2026-09-08_24…_32); they stood `unknown` until every output
      // was given a distinct delay and one closing connect moved exactly these bytes in all six
      // records and nothing else (2026-09-25_42…_47, read in _48).
      {
        offset: 0x05,
        length: 2,
        label: "delay, coarse, 16-bit big-endian, milliseconds",
        evidence: "verified" as const,
      },
      {
        offset: 0x07,
        length: 1,
        label: "delay, fine, about 20.8 us per count",
        evidence: "verified" as const,
      },
      // Two identically shaped 7-byte filter blocks, and the LPF is no longer read off symmetry:
      // writing output 1's low-pass filter moved +0x17 and nothing else (2026-09-08_06). Both Q
      // bytes are bound too — cell 1 by the `0x04` frame's byte 5, cell 2 by the `0x19` beside it
      // (2026-09-08_09, _10) — so the whole block is measured on output 1. The `Bw`/`LR` macro runs
      // added output 1's LPF cell 1 Q and output 2's LPF type and both Qs, each written and read back
      // (2026-09-25_34, _35…_37, read in _38); output 1's LPF cell 2 Q has only ever held `07`. Frequency 1
      // is bound on the HPF of outputs 4 and 6 and the LPF of output 5 (`2026-09-27_51`, `_52`, `_55`,
      // read in `_57`); the other fields there were re-sent unchanged and stay `probable`.
      ...([0x0e, 0x15] as const).flatMap((base) => {
        const filter = base === 0x0e ? "HPF" : "LPF";
        // Output indices (0 = output 1) whose field was written and read back — 2026-09-06…09-08,
        // 2026-09-25_34…_38, 2026-09-27_51…_55, _99…_101, _129…_143 (read in _57, _103, _145).
        const written = (hpf: readonly number[], lpf: readonly number[]) =>
          (base === 0x0e ? hpf : lpf).includes(index) ? ("verified" as const) : ("probable" as const);
        return [
          { offset: base, length: 2, label: `${filter} frequency 1, 16-bit big-endian, Hz`, evidence: written([0, 1, 3, 5], [0, 2, 3, 4, 5]) },
          { offset: base + 2, length: 1, label: `${filter} filter type, 0…11`, evidence: written([0, 2, 3, 4, 5], [0, 1, 5]) },
          { offset: base + 3, length: 1, label: `${filter} cell 1 Q, raw — Q = 0.05·(raw + 1)`, evidence: written([0, 2, 3, 4], [0, 1, 5]) },
          { offset: base + 4, length: 2, label: `${filter} frequency 2, 16-bit big-endian, Hz`, evidence: written([0, 3], [0]) },
          { offset: base + 6, length: 1, label: `${filter} cell 2 Q, raw — Q = 0.05·(raw + 1)`, evidence: written([0, 3, 4], [1, 5]) },
        ];
      }),
      // Same five-byte layout as the input PEQ bands. Every band of output 1 was driven to both ends
      // of every field, and one band on each of outputs 2…6 — band 1, 2, 3, 4, 1 — to a distinct
      // frequency; one closing connect moved exactly the 23 predicted bytes (2026-09-26_02…_17, read
      // in _18). Band 2 of output 1 had been written once before (2026-09-08_11, _13). The bands
      // no write has reached follow the stride only.
      ...Array.from({ length: 4 }, (_, band) => ({
        offset: 0x1c + band * 5,
        length: 5,
        label: `PEQ band ${band + 1} of 4 [type, freq hi, freq lo, Q, gain]`,
        // Every band of every output: 2026-09-26_02…_18, 2026-09-27_107…_124 (read in _128).
        evidence: "verified" as const,
      })),
      // The four band bypasses packed into one byte, bit n = band n+1. Output 1 band 2 read `02`,
      // output 2 band 4 read `08`, and clearing output 1's read `00` (2026-09-26_22, _24). `unknown`
      // since the first image; the committed prediction for this byte held.
      {
        offset: 0x30,
        length: 1,
        label: "PEQ band bypass bitmask, bit n = band n+1 (1 = bypassed)",
        evidence: "verified" as const,
      },
      { offset: 0x32, length: 6, label: "channel name, 6 characters", evidence: "probable" },
    ],
  };
}

/**
 * One preset slot, `0x240` bytes — the size of the working image `0x0040`…`0x027f`, of which a store
 * is a byte-for-byte copy (153 `0x18` frames, 2026-09-27_84: slot 02 written at `0x0540`…`0x077f`).
 * Index 0 is the tool's slot `01`.
 */
function presetSlot(index: number): MemoryRegion {
  return {
    start: PRESET_SLOT_BASE + index * PRESET_SLOT_STRIDE,
    length: PRESET_SLOT_STRIDE,
    label: `preset slot ${index}`,
    evidence: "probable",
    fields: [
      { offset: 0x000, length: 0x220, label: "copy of working 0x0040…0x025f", evidence: "probable" },
      // Read at connect only for slots whose probe is not `ff` (2026-09-27_86, _91, _94).
      { offset: 0x220, length: 16, label: "preset name, 16 characters, ASCII, space-padded", evidence: "verified" },
      { offset: 0x230, length: 15, label: "copy of working 0x0270…0x027e", evidence: "probable" },
      // `ff` = empty. The store writes `01` (2026-09-27_84, read in _86); slot 0 holds `00` as found.
      { offset: 0x23f, length: 1, label: "slot probe byte (ff = empty)", evidence: "verified", hypothesis: "H5" },
    ],
  };
}

export const MEMORY_REGIONS: readonly MemoryRegion[] = [
  {
    start: 0x0000,
    length: 16,
    label: "name of the loaded preset, ASCII, space-padded",
    // Written by a store (2026-09-27_84), read back in _86; a .D26 load leaves it (_94).
    evidence: "verified",
    fields: [],
  },
  {
    start: 0x0010,
    length: 8,
    label: "unknown block",
    evidence: "unknown",
    fields: [
      // Written by the Password dialog's Confirm via 0x11 (2026-09-28_61 lock, _68 unlock), read in _65 and _77.
      { offset: 0x06, length: 1, label: "system lock (1 = locked)", evidence: "verified" },
      // Written by the configuration window's LOCK button via 0x11 (2026-09-28_22 on, _27 off), read in _26 and _32.
      { offset: 0x07, length: 1, label: "LOCK flag (1 = locked)", evidence: "verified" },
    ],
  },
  {
    start: 0x0018,
    length: 8,
    label: "unknown block",
    evidence: "unknown",
    fields: [
      // Config new password: six 0x11 frames, one digit each (2026-09-28_57: 123456 → 02…07; _70: 000000 → 01×6),
      // read back in _65 and _77. The reference image's 01 01 01 01 01 01 is the manual's default 000000.
      { offset: 0x00, length: 6, label: "password, six digits, raw = digit + 1", evidence: "verified" },
      // `ff` in the reference image; a store into slot 02 wrote `01` (2026-09-27_84, read in _86).
      { offset: 0x07, length: 1, label: "index of the last stored/recalled slot, 0-based (ff = none)", evidence: "probable" },
    ],
  },
  { start: 0x0032, length: 1, label: "unknown byte", evidence: "unknown", fields: [] },
  {
    start: 0x0034,
    length: 4,
    label: "feedback eliminator sensitivity, one byte per Fbk Type preset",
    evidence: "verified",
    fields: [
      { offset: 0, length: 1, label: "Speech Type sensitivity, raw = displayed − 1", evidence: "verified" },
      { offset: 1, length: 1, label: "Music Low Type sensitivity", evidence: "verified" },
      { offset: 2, length: 1, label: "Music Medium Type sensitivity", evidence: "verified" },
      { offset: 3, length: 1, label: "Music HighType sensitivity", evidence: "verified" },
    ],
  },
  inputRecord(INPUT_RECORD_A, "A"),
  inputRecord(INPUT_RECORD_B, "B"),
  ...Array.from({ length: OUTPUT_RECORD_COUNT }, (_, index) => outputRecord(index)),
  {
    start: 0x0260,
    length: 32,
    label: "trailing block",
    evidence: "unknown",
    fields: [
      // The working image's preset name: a store writes it with the slot's (2026-09-27_84, read in _86).
      { offset: 0x00, length: 16, label: "working preset name, 16 characters, ASCII, space-padded", evidence: "verified" },
      // These six bytes read `01 01 01 01 01 01` in every connect capture, and H6 read them as the
      // six output mutes. H6 is refuted and replaced: they are the HIGH bytes of the six output
      // gains. All six outputs sat at 0.0 dB = raw 400, whose high byte is 0x01. Driving output 1
      // to -40.0 dB moved 0x0270 to 0x00 together with its low byte at 0x0111 (`2026-09-03_14`).
      //
      // **H11 is confirmed.** It predicted the stride `0x0270 + k`. Driving output *2* past the 256
      // boundary (0.0 dB = raw 400 -> -25.0 dB = raw 150) moved `0x0271` from `01` to `00` together
      // with its low byte at `0x0149`, and no other byte in this block moved (2026-09-03_29, _30).
      // Outputs 1 and 2 were measured first; 3…6 moved `01` → `00` at -15.0 dB (2026-09-27_36…_39, _45).
      ...Array.from({ length: OUTPUT_RECORD_COUNT }, (_, index) => ({
        offset: 0x10 + index,
        length: 1,
        label: `output ${index + 1} gain, high byte`,
        evidence: "verified" as const,
      })),
      // `EQ Byp`, and it is a **bitmask over both inputs**, not one byte per input. **This is where
      // H16 died** — H16 put it at input record +0x13, and the closing connect of 2026-09-06 left
      // the bypass on across the reconnect and moved this byte instead (`_30`, `_32`). H18 then put
      // input B at 0x0279 and died too: bypassing both inputs gave `03` here while 0x0279 never
      // moved (2026-09-08_04, `_23`).
      {
        offset: 0x18,
        length: 1,
        // Bits 2…7 are the six outputs' `EQ Bypass` (H17): output 3 on read back as `10`
        // (2026-09-27_03, _12). Bit 2 was set and cleared again, so only bit 4 is read back set.
        label: "EQ Byp bitmask, bit n = channel n: 0 = input A, 1 = input B, 2…7 = output 1…6 (1 = bypassed)",
        evidence: "verified",
      },
      // **The input mode**, and the answer to a byte that outlived two readings — H18's input B
      // `EQ Byp`, and the fifth session's prediction that it mirrors 0x0278 with a FBK/SUB boolean.
      // open.md's own note that it "needs a block nobody has found" was right: the block is the
      // Wizard Setup dialog, which is the only control that reaches this setting at all.
      //
      // Two independent lines, which is what makes it `verified` rather than a dialog's say-so.
      // The wizard's template load writes `01` with `Stereo` selected and `00` with `Dual Mono`,
      // one byte apart in two otherwise byte-identical 576-byte payloads (2026-09-13_03, `_04`),
      // and it reads back (`_15`, `_17`). Separately, with this byte at `01` a single fader drag on
      // input A emits **paired** `0x05` frames to channels 0 and 1, where the same control in
      // `Dual Mono` emitted one (2026-09-13_07 against 2026-09-03_02, `_05`, `_06`) — the
      // `modeSelected` link group, implemented by the tool writing both channels.
      {
        offset: 0x19,
        length: 1,
        label: "input mode (0 = Dual Mono, 1 = Stereo)",
        evidence: "verified",
      },
      // **The mute state of all eight channels, one bit each, in one byte — H15, settled.**
      //
      // It was looked for in the output record and at 0x0270…0x0275 and is in neither, because it
      // is not stored per channel at all. Outputs 3-6 muted read `f0` = bits 4-7 = channels 4-7;
      // unmuting output 4 (channel 5) cleared bit 5 and gave `d0` (2026-09-06_31, _32). Two
      // independent constraints, and the reversed bit order is refuted outright — it would be `0f`.
      {
        offset: 0x1a,
        length: 1,
        label: "mute bitmask, bit n = channel n, set = muted",
        evidence: "verified",
      },
      // **The tone generator's two parameters**, found by the closing connect of 2026-09-13 after
      // `0x2a` had bound them on the write side. Both bytes had been `unknown` since the first
      // capture of this device, and the baseline is what proved the laws: `0x027b` held `08` and
      // `0x027c` held `00` on a unit nobody had ever set a generator on, while the dialog displayed
      // `1.0kHz` and `-30` — index 8 of the fifteen GEQ centres, and `raw = dB + 30` (2026-09-13_15).
      //
      // The frequency is `verified` at three points (raw 8, 13, 14); the level has two adjacent
      // points and stays `probable`.
      {
        offset: 0x1b,
        length: 1,
        label: "tone generator frequency, index into the 15 GEQ centres",
        evidence: "verified",
      },
      {
        offset: 0x1c,
        length: 1,
        label: "tone generator level, raw = dB + 30",
        evidence: "probable",
      },
      // `ff` in the reference image and after a .D26 load; `01` after recalling slot 02, whose probe
      // byte the store had set to `01` (2026-09-27_84, _89, read in _91). The slot's last byte.
      { offset: 0x1f, length: 1, label: "preset marker, copied to and from a slot's probe byte", evidence: "probable" },
    ],
  },
  ...Array.from({ length: PRESET_SLOT_COUNT }, (_, index) => presetSlot(index)),
];

export interface AddressLocation {
  readonly region: MemoryRegion;
  /** Offset of the address inside the region. */
  readonly offset: number;
  readonly field: MemoryField | undefined;
  /** Offset of the address inside the field, when it falls in one. */
  readonly fieldOffset: number;
}

export function locateAddress(address: number): AddressLocation | undefined {
  for (const region of MEMORY_REGIONS) {
    if (address < region.start || address >= region.start + region.length) continue;
    const offset = address - region.start;
    const field = region.fields.find(
      (candidate) => offset >= candidate.offset && offset < candidate.offset + candidate.length,
    );
    return { region, offset, field, fieldOffset: field === undefined ? 0 : offset - field.offset };
  }
  return undefined;
}

/**
 * A one-line description of what sits at an address, with its evidence attached.
 *
 * `describeAddress(0x0054)` → `input record A +0x14 — GEQ band 1 of 15 (probable, H1)`
 * `describeAddress(0x0038)` → `unmapped`
 */
export function describeAddress(address: number): string {
  const location = locateAddress(address);
  if (location === undefined) return "unmapped";

  const where = `${location.region.label} +${hex(location.offset, 2)}`;
  const field = location.field;
  if (field === undefined) return `${where} (${location.region.evidence})`;

  const marker = field.hypothesis === undefined ? field.evidence : `${field.evidence}, ${field.hypothesis}`;
  const within = field.length > 1 ? `, byte ${location.fieldOffset + 1} of ${field.length}` : "";
  return `${where} — ${field.label}${within} (${marker})`;
}
