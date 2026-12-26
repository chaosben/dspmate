/**
 * The address table against protocol/parameters.md.
 *
 * These are arithmetic assertions, not protocol claims: they check that the table in code says the
 * same thing as the table in the document. Nothing here is evidence about the device — the evidence
 * is the two byte-identical connect captures, and it is asserted in the analyzer's golden tests.
 */

import { describe, expect, it } from "vitest";
import {
  INPUT_RECORD_A,
  INPUT_RECORD_B,
  INPUT_RECORD_LENGTH,
  MEMORY_REGIONS,
  OUTPUT_RECORD_BASE,
  OUTPUT_RECORD_COUNT,
  OUTPUT_RECORD_LENGTH,
  PRESET_SLOT_BASE,
  PRESET_SLOT_COUNT,
  PRESET_SLOT_STRIDE,
  describeAddress,
  locateAddress,
} from "./memory-map.ts";

describe("the i2600 address table", () => {
  it("places the two input records back to back, ending where the outputs begin", () => {
    expect(INPUT_RECORD_B).toBe(INPUT_RECORD_A + INPUT_RECORD_LENGTH);
    expect(INPUT_RECORD_B + INPUT_RECORD_LENGTH).toBe(OUTPUT_RECORD_BASE);
    // `+0x00` was an unexplained byte until 2026-09-13, when the wizard's template load bound it as
    // the input source — which is why this assertion names a field where it used to name none.
    expect(describeAddress(INPUT_RECORD_B)).toBe(
      "input record B +0x00 — input source (0 = Analog, 1 = Digital AES/EBU, 2 = Pink Noise, " +
        "3 = Tone Generator) (verified)",
    );
    // The last three bytes of each input record are not input parameters at all — they hold three
    // outputs' compressor makeup (2026-09-08_24…_32). The record stride is unaffected: input B's
    // gain still sits at 0x00a9, three bytes past output 1's makeup.
    expect(describeAddress(0x010f)).toBe(
      "input record B +0x67 — compressor makeup of output 6 — not an input parameter (verified)",
    );
  });

  it("places the six output records to end exactly at the trailing block", () => {
    expect(OUTPUT_RECORD_BASE + OUTPUT_RECORD_COUNT * OUTPUT_RECORD_LENGTH).toBe(0x0260);
    expect(describeAddress(0x0110)).toBe(
      "output record 1 +0x00 — matrix source (0 = InA, 1 = InB, 2 = InA+InB) (verified)",
    );
    expect(describeAddress(0x0228)).toBe(
      "output record 6 +0x00 — matrix source (0 = InA, 1 = InB, 2 = InA+InB) (verified)",
    );
    expect(locateAddress(0x025f)?.region.label).toBe("output record 6");
    expect(locateAddress(0x025f)?.offset).toBe(0x37);
    expect(locateAddress(0x0260)?.region.label).toBe("trailing block");
  });

  it("marks only the GEQ bands that were actually written as verified", () => {
    // Every band of both inputs (2026-09-03_04, _11; 2026-09-27_146…_158, _210…_223, read in _174, _234).
    expect(describeAddress(0x0054)).toBe("input record A +0x14 — GEQ band 1 of 15 (verified)");
    expect(describeAddress(0x0055)).toBe("input record A +0x15 — GEQ band 2 of 15 (verified)");
    expect(describeAddress(0x0056)).toBe("input record A +0x16 — GEQ band 3 of 15 (verified)");
    expect(describeAddress(0x0062)).toBe("input record A +0x22 — GEQ band 15 of 15 (verified)");
    expect(describeAddress(0x00be)).toBe("input record B +0x16 — GEQ band 3 of 15 (verified)");
    expect(describeAddress(0x00bc)).toBe("input record B +0x14 — GEQ band 1 of 15 (verified)");
  });

  it("keeps the output gain's two halves apart, and says where the other one is", () => {
    // The 16-bit gain is split across two non-adjacent addresses. A reader who finds one half must
    // be told about the other, or they will decode a byte as if it were the whole value.
    expect(describeAddress(0x0111)).toBe("output record 1 +0x01 — gain, low byte (high byte at 0x0270) (verified)");
    expect(describeAddress(0x0270)).toBe("trailing block +0x10 — output 1 gain, high byte (verified)");
    // Outputs 1 and 2 are measured, so H11's stride is confirmed and its marker is gone. Outputs
    // 3…6 follow that stride but were never written, so they stay `probable`.
    expect(describeAddress(0x0271)).toBe("trailing block +0x11 — output 2 gain, high byte (verified)");
    expect(describeAddress(0x0149)).toBe("output record 2 +0x01 — gain, low byte (high byte at 0x0271) (verified)");
    // The Bw/LR runs of 2026-09-25: written in _34 and _35…_37, read back in _38.
    expect(describeAddress(0x0128)).toBe("output record 1 +0x18 — LPF cell 1 Q, raw — Q = 0.05·(raw + 1) (verified)");
    expect(describeAddress(0x012b)).toBe("output record 1 +0x1b — LPF cell 2 Q, raw — Q = 0.05·(raw + 1) (probable)");
    expect(describeAddress(0x015f)).toBe("output record 2 +0x17 — LPF filter type, 0…11 (verified)");
    expect(describeAddress(0x0160)).toBe("output record 2 +0x18 — LPF cell 1 Q, raw — Q = 0.05·(raw + 1) (verified)");
    expect(describeAddress(0x0163)).toBe("output record 2 +0x1b — LPF cell 2 Q, raw — Q = 0.05·(raw + 1) (verified)");
    expect(describeAddress(0x015d)).toBe("output record 2 +0x15 — LPF frequency 1, 16-bit big-endian, Hz, byte 1 of 2 (probable)");
    expect(describeAddress(0x0272)).toBe("trailing block +0x12 — output 3 gain, high byte (verified)");
    expect(describeAddress(0x0181)).toBe("output record 3 +0x01 — gain, low byte (high byte at 0x0272) (verified)");
  });

  it("input +0x13 is the FBK/SUB selector — the fifth reading, after four died", () => {
    // 1. Channel index: the 104-byte record length once rested on it, and both records read 01 on
    //    2026-09-03. Retracted; the length now rests on GEQ band 1 measured in both records.
    // 2. `Sel EQ`: switching input A to PEQ moved +0x12 and left +0x13 alone (2026-09-03_18, _30).
    // 3. `EQ Byp` (H16): the bypass was held on across a reconnect and moved 0x0278 instead
    //    (2026-09-06_30, _32).
    // 4. "No candidate left, and no cheap capture that would produce one" — open.md said so in as
    //    many words, and the capture that produced one cost a single click (2026-09-08_22).
    //
    // The fifth reading is measured, not inferred: switching input A from sub-harmonics to the
    // feedback eliminator sent `0x26` with `00` and moved this byte from `01` to `00` (`_23`).
    expect(describeAddress(0x0053)).toBe(
      "input record A +0x13 — FBK/SUB selector (0 = feedback eliminator, 1 = sub-harmonics) (verified)",
    );
    expect(describeAddress(0x0052)).toBe("input record A +0x12 — Sel EQ (0 = GEQ 15, 1 = PEQ 7) (verified)");
    expect(0x00bc - 0x0054).toBe(INPUT_RECORD_LENGTH);
  });

  it("binds the eliminator block from notches the device placed itself — 2026-09-27_269…_285", () => {
    // Slot 1 read 09 c3 = 2499 Hz and slots 2…7 03 eb = 1003 Hz in the connect _274, as the tool's
    // Notch Filter View displayed them; the mask +0x61 read 7f / 01 / 00 across both clears.
    expect(describeAddress(0x008c)).toBe(
      "input record A +0x4c — feedback eliminator notch 1 of 7 — frequency, BE raw Hz, byte 1 of 2 (verified)",
    );
    expect(describeAddress(0x008e)).toBe(
      "input record A +0x4e — feedback eliminator notch 1 of 7 — third byte, 00 unused / 07 once placed, meaning open (unknown)",
    );
    expect(describeAddress(0x00a1)).toBe(
      "input record A +0x61 — feedback eliminator active-notch mask, bit k = notch k+1 inserted (verified)",
    );
    expect(describeAddress(0x0087)).toBe("input record A +0x47 — feedback eliminator active flag, 1 = running (verified)");
    expect(0x09c3).toBe(2499);
    expect(0x03eb).toBe(1003);
  });

  it("fills the twelve bytes at +0x06 with the noise gate and the AGC — 2026-09-08_23", () => {
    // A structural prediction rather than a search: the gate needs four fields and the AGC eight,
    // and the unexplained run was exactly twelve bytes long.
    expect(describeAddress(0x0046)).toBe("input record A +0x06 — noise gate bypass (1 = bypassed) (verified)");
    expect(describeAddress(0x0047)).toBe("input record A +0x07 — noise gate threshold, dBu + 80 (verified)");
    expect(describeAddress(0x004a)).toBe("input record A +0x0a — AGC bypass (1 = bypassed) (verified)");
    expect(describeAddress(0x0051)).toBe("input record A +0x11 — AGC Cmp Ratio (0 = 16:1 … 4 = 1:1) (verified)");
  });

  it("puts three outputs' compressor makeup in each input record's tail — 2026-09-08_24…_32", () => {
    // Where the record model stops describing the device. H20 expected these in the output record's
    // unexplained +0x05…+0x07, and those bytes never moved — they turned out to be the output delay
    // (H28, 2026-09-25_48).
    expect(describeAddress(0x00a5)).toBe(
      "input record A +0x65 — compressor makeup of output 1 — not an input parameter (verified)",
    );
    expect(describeAddress(0x010d)).toBe(
      "input record B +0x65 — compressor makeup of output 4 — not an input parameter (verified)",
    );
    expect(describeAddress(0x0115)).toBe(
      "output record 1 +0x05 — delay, coarse, 16-bit big-endian, milliseconds, byte 1 of 2 (verified)",
    );
  });

  it("reads the output delay at +0x05…+0x07 of every output record — H28, 2026-09-25_48", () => {
    // Each output was given a distinct delay (2026-09-25_42…_47) and the closing connect moved these
    // bytes in all six records and nothing else, 15 changed of 679.
    for (const [index, base] of [0x0110, 0x0148, 0x0180, 0x01b8, 0x01f0, 0x0228].entries()) {
      expect(describeAddress(base + 0x06)).toBe(
        `output record ${index + 1} +0x06 — delay, coarse, 16-bit big-endian, milliseconds, byte 2 of 2 (verified)`,
      );
      expect(describeAddress(base + 0x07)).toBe(
        `output record ${index + 1} +0x07 — delay, fine, about 20.8 us per count (verified)`,
      );
    }
  });

  it("packs gain and both halves of the delay into the front of an input record", () => {
    // All three were located by driving the parameter and diffing a connect image. The delay is two
    // fields with two units, and the map has to say so or a reader will decode +0x03 as the whole
    // value — see the delay note in scaling.ts.
    expect(describeAddress(0x0041)).toBe("input record A +0x01 — gain, 16-bit big-endian, byte 1 of 2 (verified)");
    expect(describeAddress(0x0042)).toBe("input record A +0x02 — gain, 16-bit big-endian, byte 2 of 2 (verified)");
    expect(describeAddress(0x0043)).toBe(
      "input record A +0x03 — delay, coarse, 16-bit big-endian, milliseconds, byte 1 of 2 (verified)",
    );
    expect(describeAddress(0x0045)).toBe("input record A +0x05 — delay, fine, about 20.8 us per count (verified)");
    // Input B has the same layout at the same offsets. Its gain is `verified` since 2026-09-13, when
    // input B's fader was dragged to its stop and the closing connect read raw 0 back at 0x00a9
    // (2026-09-13_46, `_49`); most else on B is still `probable` from the 104-byte stride.
    expect(describeAddress(INPUT_RECORD_B + 0x01)).toBe(
      "input record B +0x01 — gain, 16-bit big-endian, byte 1 of 2 (verified)",
    );
    expect(describeAddress(INPUT_RECORD_B + 0x05)).toBe(
      "input record B +0x05 — delay, fine, about 20.8 us per count (probable)",
    );
    // Measured on B on 2026-09-25: 138 ms via `0x02` channel 0x01 read back as `8a` at 0x00ac, Cmp Time
    // raw 1 at 0x00b4 and mix 10 % at 0x010b, input A unchanged (2026-09-25_16, _17, _20, closing _21).
    expect(describeAddress(INPUT_RECORD_B + 0x04)).toBe(
      "input record B +0x04 — delay, coarse, 16-bit big-endian, milliseconds, byte 2 of 2 (verified)",
    );
    expect(describeAddress(INPUT_RECORD_B + 0x0c)).toBe(
      "input record B +0x0c — AGC Cmp Time, raw (index into AGC_CMP_TIME) (verified)",
    );
    expect(describeAddress(INPUT_RECORD_B + 0x63)).toBe("input record B +0x63 — sub-harmonics mix, raw = percent (verified)");
    expect(describeAddress(INPUT_RECORD_B + 0x62)).toBe("input record B +0x62 — sub-harmonics bypass, 1 = bypassed (verified)");
  });

  it("names the output PEQ bands and their packed bypass byte (2026-09-26_18, _22, _24)", () => {
    expect(describeAddress(0x0140)).toBe(
      "output record 1 +0x30 — PEQ band bypass bitmask, bit n = band n+1 (1 = bypassed) (verified)",
    );
    expect(describeAddress(0x0178)).toBe(
      "output record 2 +0x30 — PEQ band bypass bitmask, bit n = band n+1 (1 = bypassed) (verified)",
    );
    expect(describeAddress(0x0141)).toBe("output record 1 +0x31 (probable)");
    // Output 6 band 1 frequency, read back as 1a 0a after 2026-09-26_17.
    expect(describeAddress(0x0245)).toBe(
      "output record 6 +0x1d — PEQ band 1 of 4 [type, freq hi, freq lo, Q, gain], byte 2 of 5 (verified)",
    );
    // Output 6 band 2 was never written; it follows the stride only.
    expect(describeAddress(0x024a)).toBe(
      "output record 6 +0x22 — PEQ band 2 of 4 [type, freq hi, freq lo, Q, gain], byte 2 of 5 (verified)",
    );
  });

  it("reports which byte of a multi-byte field an address is, and names the PEQ layout", () => {
    // H2 is confirmed: the `0x05` write frame carries these five bytes in this order, and the
    // connect burst read them back here. The label spells the layout out because a reader who lands
    // on byte 3 of 5 needs to know it is the frequency low byte, not a whole value.
    const layout = "PEQ band 1 of 7 [type, freq hi, freq lo, Q, gain]";
    expect(describeAddress(0x0063)).toBe(`input record A +0x23 — ${layout}, byte 1 of 5 (verified)`);
    expect(describeAddress(0x0065)).toBe(`input record A +0x25 — ${layout}, byte 3 of 5 (verified)`);
    expect(describeAddress(0x0068)).toBe(
      "input record A +0x28 — PEQ band 2 of 7 [type, freq hi, freq lo, Q, gain], byte 1 of 5 (verified)",
    );
    expect(describeAddress(0x00d0)).toBe(
      "input record B +0x28 — PEQ band 2 of 7 [type, freq hi, freq lo, Q, gain], byte 1 of 5 (verified)",
    );
  });

  it("puts the 50 preset probes where the connect burst read them — the last byte of each slot", () => {
    for (let slot = 0; slot < PRESET_SLOT_COUNT; slot += 1) {
      const probe = 0x053f + slot * PRESET_SLOT_STRIDE;
      const location = locateAddress(probe);
      expect(location?.region.label).toBe(`preset slot ${slot}`);
      expect(location?.field?.label).toBe("slot probe byte (ff = empty)");
      expect(location?.field?.hypothesis).toBe("H5");
    }
    expect(PRESET_SLOT_BASE).toBe(0x0300);
    expect(0x053f + (PRESET_SLOT_COUNT - 1) * PRESET_SLOT_STRIDE).toBe(0x737f);
  });

  it("lays a slot out as the working image — store into slot 02, 2026-09-27_84, read in _86", () => {
    // The store copied 0x0040… to 0x0540…, the name to 0x0760 and set the probe 0x077f to 01.
    expect(describeAddress(0x0540)).toBe("preset slot 1 +0x00 — copy of working 0x0040…0x025f, byte 1 of 544 (probable)");
    expect(describeAddress(0x0760)).toBe(
      "preset slot 1 +0x220 — preset name, 16 characters, ASCII, space-padded, byte 1 of 16 (verified)",
    );
    expect(locateAddress(0x077f)?.field?.evidence).toBe("verified");
    expect(describeAddress(0x0260)).toBe(
      "trailing block +0x00 — working preset name, 16 characters, ASCII, space-padded, byte 1 of 16 (verified)",
    );
    expect(locateAddress(0x001f)?.field?.label).toBe("index of the last stored/recalled slot, 0-based (ff = none)");
    // LOCK: written by 0x11 in 2026-09-28_22, read back in _26.
    expect(describeAddress(0x0017)).toBe("unknown block +0x07 — LOCK flag (1 = locked) (verified)");
    // Password dialog: system lock in 2026-09-28_61, password 123456 in _57, both read back in _65.
    expect(describeAddress(0x0016)).toBe("unknown block +0x06 — system lock (1 = locked) (verified)");
    expect(describeAddress(0x0018)).toBe("unknown block +0x00 — password, six digits, raw = digit + 1, byte 1 of 6 (verified)");
  });

  it("says `unmapped` for an address no capture ever read", () => {
    // The gaps parameters.md lists as never touched by the tool.
    expect(describeAddress(0x0038)).toBe("unmapped");
    expect(describeAddress(0x0020)).toBe("unmapped");
    expect(locateAddress(0x0033)).toBeUndefined();
  });

  it("carries an evidence marker on every region and every field", () => {
    // Rule: nothing in this table may print as a bare fact. Enforced here rather than by review.
    for (const region of MEMORY_REGIONS) {
      expect(["verified", "probable", "unknown"]).toContain(region.evidence);
      for (const field of region.fields) {
        expect(["verified", "probable", "unknown"]).toContain(field.evidence);
        expect(field.offset + field.length).toBeLessThanOrEqual(region.length);
      }
    }
  });

  it("has no overlapping regions", () => {
    const sorted = [...MEMORY_REGIONS].sort((a, b) => a.start - b.start);
    for (const [index, region] of sorted.entries()) {
      const next = sorted[index + 1];
      if (next === undefined) continue;
      expect(region.start + region.length).toBeLessThanOrEqual(next.start);
    }
  });
});
