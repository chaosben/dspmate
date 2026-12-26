/**
 * Encoder tests: every expected byte sequence is one the original tool actually sent, cited by
 * capture and line. encode(value) → observed bytes is the direction that decides whether the app may
 * be allowed near the hardware at all.
 */

import { describe, expect, it } from "vitest";
import { formatHex } from "../hex.ts";
import {
  CHANNEL_INPUT_A,
  CHANNEL_INPUT_B,
  CHANNEL_MAX,
  CHANNEL_OUTPUT_BASE,
  COMMAND,
  GEQ_BAND_COUNT,
  READ_MAX_COUNT,
  commandName,
  encodeDisconnect,
  encodeHello,
  encodePoll,
  encodeRead,
  encodeSetGeqBand,
  encodeSetMute,
  encodeSetGain,
  encodeSetDelay,
  encodeSetPeqBand,
  encodeSetOutputSource,
  encodeSetEqMode,
  EQ_MODE,
  OUTPUT_SOURCE,
} from "./commands.ts";
import { DELAY_FINE_MS_CONTESTED, delayMaxMs, delayToRaw } from "./scaling.ts";

describe("request encoders reproduce the original tool's bytes", () => {
  it("hello — 2026-09-01_01_inital_connect.log, line 9", () => {
    expect(formatHex(encodeHello())).toBe("f0 12 00 00 00 00 00 00 00 00 00 00 f7");
  });

  it("read 4 bytes at 0x0034 — 2026-09-01_01_inital_connect.log, line 17", () => {
    expect(formatHex(encodeRead(0x0034, 4))).toBe("f0 12 00 17 00 34 04 00 00 00 00 00 f7");
  });

  it("read 1 byte at 0x053f, the first preset probe — same capture, line 19", () => {
    expect(formatHex(encodeRead(0x053f, 1))).toBe("f0 12 00 17 05 3f 01 00 00 00 00 00 f7");
  });

  it("read 8 bytes at 0x0520, the preset name — the address is big-endian", () => {
    expect(formatHex(encodeRead(0x0520, 8))).toBe("f0 12 00 17 05 20 08 00 00 00 00 00 f7");
  });

  it("read at 0x00f0 — the address byte that looks like a frame start", () => {
    expect(formatHex(encodeRead(0x00f0, 4))).toBe("f0 12 00 17 00 f0 04 00 00 00 00 00 f7");
  });

  it("poll, both selectors — 2026-09-01_02_open_config_window.log, lines 9 and 11", () => {
    expect(formatHex(encodePoll(0x00))).toBe("f0 12 00 13 00 00 00 00 00 00 00 00 f7");
    expect(formatHex(encodePoll(0x04))).toBe("f0 12 00 13 04 00 00 00 00 00 00 00 f7");
  });

  it("mute and unmute output 3 — 2026-09-02_04_routing_changed.log, lines 503 and 573", () => {
    expect(formatHex(encodeSetMute(4, false))).toBe("f0 12 00 09 04 00 00 00 00 00 00 00 f7");
    expect(formatHex(encodeSetMute(4, true))).toBe("f0 12 00 09 04 00 00 00 00 00 00 01 f7");
  });

  it("makes mute a set, not a toggle: the same state encodes to the same frame twice", () => {
    expect(formatHex(encodeSetMute(4, false))).toBe(formatHex(encodeSetMute(4, false)));
  });
});

describe("encoders refuse what the frame cannot hold", () => {
  it("rejects a read wider than the payload", () => {
    expect(() => encodeRead(0x0040, READ_MAX_COUNT + 1)).toThrow(RangeError);
    expect(() => encodeRead(0x0040, 0)).toThrow(RangeError);
  });

  it("rejects an address outside 16 bits", () => {
    expect(() => encodeRead(0x10000, 1)).toThrow(RangeError);
    expect(() => encodeRead(-1, 1)).toThrow(RangeError);
  });

  it("rejects a channel outside the eight the device has", () => {
    expect(() => encodeSetMute(CHANNEL_MAX + 1, true)).toThrow(RangeError);
    expect(() => encodeSetMute(1.5, true)).toThrow(RangeError);
  });
});

describe("command names", () => {
  it("names the observed commands and nothing else", () => {
    expect(commandName(COMMAND.hello)).toBe("hello");
    expect(commandName(COMMAND.setMute)).toBe("setMute");
    expect(commandName(COMMAND.poll)).toBe("poll");
    expect(commandName(COMMAND.read)).toBe("read");
    // `0x21` stood here as the never-captured example until 2026-09-13. It has since been observed
    // nine times, so it is a command like any other and a different byte has to carry the point.
    // `0x22` is the neighbour of one real command and one byte off another — exactly the shape of an
    // opcode someone would guess at — and no capture has ever shown it.
    expect(commandName(0x21)).toBe("unknown21");
    expect(commandName(0x22)).toBeUndefined();
  });
});

describe("the 2026-09-03 write commands reproduce the frames the tool sent", () => {
  // Each expectation is a line from a capture. If an encoder drifts, it drifts away from a byte
  // sequence a real device accepted — which is the only bar that matters before sending anything.

  it("0x05 — input A, band 1, +0.5 dB (2026-09-03_02, line 2478)", () => {
    expect(formatHex(encodeSetGeqBand(0, 0, 0.5))).toBe("f0 12 00 05 00 00 00 00 00 00 00 19 f7");
  });

  it("0x05 — input A, band 1, +12.0 dB (2026-09-03_05, line 237)", () => {
    expect(formatHex(encodeSetGeqBand(0, 0, 12))).toBe("f0 12 00 05 00 00 00 00 00 00 00 30 f7");
  });

  it("0x05 — input A, band 1, −12.0 dB (2026-09-03_06, line 3335)", () => {
    expect(formatHex(encodeSetGeqBand(0, 0, -12))).toBe("f0 12 00 05 00 00 00 00 00 00 00 00 f7");
  });

  it("0x05 — input A, band 1, 0.0 dB (2026-09-03_07, line 3878)", () => {
    expect(formatHex(encodeSetGeqBand(0, 0, 0))).toBe("f0 12 00 05 00 00 00 00 00 00 00 18 f7");
  });

  it("0x05 — input A, band 2, +3.0 dB (2026-09-03_08, line 1634)", () => {
    // The frame that separated "offset 4 is the channel" from "offset 4 is the band index".
    expect(formatHex(encodeSetGeqBand(0, 1, 3))).toBe("f0 12 00 05 00 01 00 00 00 00 00 1e f7");
  });

  it("0x05 — input B, band 1, −6.0 dB (2026-09-03_09, line 1312)", () => {
    expect(formatHex(encodeSetGeqBand(1, 0, -6))).toBe("f0 12 00 05 01 00 00 00 00 00 00 0c f7");
  });

  it("0x01 — output 1, −6.0 dB (2026-09-03_10, line 1127)", () => {
    expect(formatHex(encodeSetGain(2, -6))).toBe("f0 12 00 01 02 00 00 00 00 01 00 54 f7");
  });

  it("0x01 — output 1, +15.0 dB (2026-09-03_12, line 176)", () => {
    // Raw 550 needs both halves; this is the frame that proved the value is 16-bit.
    expect(formatHex(encodeSetGain(2, 15))).toBe("f0 12 00 01 02 00 00 00 00 02 00 26 f7");
  });

  it("0x01 — output 1, −15.0 dB (2026-09-03_13, line 2529)", () => {
    expect(formatHex(encodeSetGain(2, -15))).toBe("f0 12 00 01 02 00 00 00 00 00 00 fa f7");
  });

  it("0x01 — output 1, −40.0 dB (2026-09-03_13, line 2699)", () => {
    expect(formatHex(encodeSetGain(2, -40))).toBe("f0 12 00 01 02 00 00 00 00 00 00 00 f7");
  });

  it("0x0f — disconnect (2026-09-03_04, line 1130)", () => {
    expect(formatHex(encodeDisconnect())).toBe("f0 12 00 0f 00 00 00 00 00 00 00 00 f7");
  });

  it("refuses a band index the device does not have", () => {
    expect(() => encodeSetGeqBand(0, GEQ_BAND_COUNT, 0)).toThrow(/band must be an integer in 0…14/);
    expect(() => encodeSetGeqBand(0, -1, 0)).toThrow(/band must be an integer in 0…14/);
  });

  it("refuses a value outside the range rather than clamping it", () => {
    // The encoders inherit this from the scaling, so an out-of-range dB never becomes a frame.
    expect(() => encodeSetGeqBand(0, 0, 12.5)).toThrow(/outside/);
    expect(() => encodeSetGain(2, 16)).toThrow(/outside/);
    expect(() => encodeSetGain(2, -41)).toThrow(/outside/);
  });

  it("refuses a channel outside the meter numbering", () => {
    expect(() => encodeSetGain(CHANNEL_MAX + 1, 0)).toThrow(/channel must be an integer/);
    expect(() => encodeSetGeqBand(-1, 0, 0)).toThrow(/channel must be an integer/);
  });
});

describe("the write commands the second 2026-09-03 session added", () => {
  // Every expectation here is a frame the original tool actually sent, cited by capture and line.
  // An encoder is only allowed to reproduce shapes that were observed.

  it("sets an input gain with the same command and law as an output gain", () => {
    // The command was called `setOutputGain` until this frame existed. `0x01` carries both.
    expect(formatHex(encodeSetGain(CHANNEL_INPUT_A, 6))).toBe("f0 12 00 01 00 00 00 00 00 01 00 cc f7");
    // 2026-09-03_17_in_a_gain_0_to_plus6.log, line 2874 — raw 460 = 10 · (6 + 40).
    expect(formatHex(encodeSetGain(CHANNEL_OUTPUT_BASE + 1, -25))).toBe("f0 12 00 01 03 00 00 00 00 00 00 96 f7");
    // 2026-09-03_29_out2_gain_0_to_minus25.log, line 1586 — raw 150, and the high byte really is 0.
  });

  it("gives an input the same range as an output — the manual's narrower one is refuted", () => {
    // This test asserted the opposite until 2026-09-13: that -40 dB is a legal *output* gain and not
    // a legal input gain, because the manual's menu tree gives the input `-15 db … +15 dB`. Dragging
    // input A's fader to both stops refuted it, and the frames below are the tool's own.
    expect(formatHex(encodeSetGain(CHANNEL_INPUT_A, -40))).toBe("f0 12 00 01 00 00 00 00 00 00 00 00 f7");
    // 2026-09-13_44_in_a_gain_to_lower_stop.log, line 705.
    expect(formatHex(encodeSetGain(CHANNEL_INPUT_A, 15))).toBe("f0 12 00 01 00 00 00 00 00 02 00 26 f7");
    // 2026-09-13_45_in_a_gain_to_upper_stop.log, line 683.
    expect(formatHex(encodeSetGain(CHANNEL_INPUT_B, -40))).toBe("f0 12 00 01 01 00 00 00 00 00 00 00 f7");
    // 2026-09-13_46_in_b_gain_to_lower_stop.log, line 647 — the first 0x01 ever sent to input B.
    expect(formatHex(encodeSetGain(CHANNEL_OUTPUT_BASE, -40))).toBe("f0 12 00 01 02 00 00 00 00 00 00 00 f7");
  });

  it("still refuses a gain past the stop on either kind of channel", () => {
    expect(() => encodeSetGain(CHANNEL_INPUT_A, -41)).toThrow(/outside/);
    expect(() => encodeSetGain(CHANNEL_INPUT_A, 16)).toThrow(/outside/);
    expect(() => encodeSetGain(CHANNEL_OUTPUT_BASE, -41)).toThrow(/outside/);
  });

  it("sets a delay as two fields with two units", () => {
    expect(formatHex(encodeSetDelay(CHANNEL_INPUT_A, 10))).toBe("f0 12 00 02 00 00 00 00 00 00 0a 00 f7");
    // 2026-09-03_26_in_a_delay_0_to_10ms.log, line 2688 — coarse 10 ms, fine 0.
    expect(formatHex(encodeSetDelay(CHANNEL_INPUT_A, 10.4992))).toBe("f0 12 00 02 00 00 00 00 00 00 0a 18 f7");
    // 2026-09-03_27, line 2484 — the operator typed 10.5 and the tool displayed 10.499, which is
    // 10 ms + 24 fine counts at the tool's own 20.8 µs. That display is the evidence for the unit.
    expect(formatHex(encodeSetDelay(CHANNEL_INPUT_A, delayMaxMs()))).toBe("f0 12 00 02 00 00 00 00 00 02 56 30 f7");
    // 2026-09-03_28, line 1166 — typed 600, snapped to 598.998 = 598 ms + 48 fine.
  });

  it("sets every output's delay with the input's layout — 2026-09-25_40…_47", () => {
    // Channels 02…07 = outputs 1…6; each value distinct so that one closing connect (_48) separated
    // the six read addresses. The fine counts are the tool's rounding of what was typed.
    expect(formatHex(encodeSetDelay(0x02, 24))).toBe("f0 12 00 02 02 00 00 00 00 00 18 00 f7"); // _40 line 894, a drag
    expect(formatHex(encodeSetDelay(0x02, 598))).toBe("f0 12 00 02 02 00 00 00 00 02 56 00 f7"); // _41 line 880, the slider's stop
    expect(formatHex(encodeSetDelay(0x02, 100.5))).toBe("f0 12 00 02 02 00 00 00 00 00 64 18 f7"); // _42 line 856, typed 100,5
    expect(formatHex(encodeSetDelay(0x03, 200))).toBe("f0 12 00 02 03 00 00 00 00 00 c8 00 f7"); // _43 line 652
    expect(formatHex(encodeSetDelay(0x04, 300.25))).toBe("f0 12 00 02 04 00 00 00 00 01 2c 0c f7"); // _44 line 734
    expect(formatHex(encodeSetDelay(0x05, 400.75))).toBe("f0 12 00 02 05 00 00 00 00 01 90 24 f7"); // _45 line 968
    // Typed 500,1: 0.1 / 0.0208 = 4.81, and the tool sent 5 — it rounds, it does not truncate.
    expect(formatHex(encodeSetDelay(0x06, 500.1))).toBe("f0 12 00 02 06 00 00 00 00 01 f4 05 f7"); // _46 line 711
    expect(formatHex(encodeSetDelay(0x07, delayMaxMs()))).toBe("f0 12 00 02 07 00 00 00 00 02 56 30 f7"); // _47 line 2759, typed 600
  });

  it("sets input B's delay — 2026-09-25_16 line 1612", () => {
    // The end of a watched drag: the ms field read `138 ms` 80 ms after this frame; the closing connect
    // read `8a` at 0x00ac (2026-09-25_21).
    expect(formatHex(encodeSetDelay(CHANNEL_INPUT_B, 138))).toBe("f0 12 00 02 01 00 00 00 00 00 8a 00 f7");
  });

  it("switches input B's Sel EQ both ways — 2026-09-25_13 line 932, _14 line 612", () => {
    expect(formatHex(encodeSetEqMode(CHANNEL_INPUT_B, EQ_MODE.peq7))).toBe("f0 12 00 25 01 00 00 00 00 00 00 01 f7");
    // The first `GEQ 15 Bands` write in any capture.
    expect(formatHex(encodeSetEqMode(CHANNEL_INPUT_B, EQ_MODE.geq15))).toBe("f0 12 00 25 01 00 00 00 00 00 00 00 f7");
  });

  it("puts the delay maximum where the manual's three competing numbers meet", () => {
    // A2: the manual says 600 / 598.998 / 599 in three places. They are one device state computed
    // three ways, and the wire holds the state: coarse 598, fine 48.
    expect(delayToRaw(delayMaxMs())).toEqual({ coarse: 598, fine: 48 });
    expect(delayMaxMs()).toBeCloseTo(598.9984, 9);
    expect(delayMaxMs(DELAY_FINE_MS_CONTESTED)).toBeCloseTo(599, 9);
    expect(() => encodeSetDelay(CHANNEL_INPUT_A, 600)).toThrow(/outside/);
  });

  it("writes a whole PEQ band, because that is what the tool does", () => {
    const band = { type: 0x01, frequencyHz: 2000, q: 1, dB: 0, bypassed: false };
    expect(formatHex(encodeSetPeqBand(CHANNEL_INPUT_A, 0, band))).toBe("f0 12 00 05 00 00 00 01 07 d0 07 18 f7");
    // 2026-09-03_19, line 3405. Only the frequency was changed, and all four values travelled.
    expect(formatHex(encodeSetPeqBand(CHANNEL_INPUT_A, 0, { ...band, dB: 6 }))).toBe(
      "f0 12 00 05 00 00 00 01 07 d0 07 24 f7", // 2026-09-03_20, line 1199
    );
    expect(formatHex(encodeSetPeqBand(CHANNEL_INPUT_A, 0, { ...band, dB: -12 }))).toBe(
      "f0 12 00 05 00 00 00 01 07 d0 07 00 f7", // 2026-09-03_20, line 1359 — A4's floor
    );
    expect(formatHex(encodeSetPeqBand(CHANNEL_INPUT_A, 0, { ...band, q: 20, dB: -12 }))).toBe(
      "f0 12 00 05 00 00 00 01 07 d0 c5 00 f7", // 2026-09-03_21, line 1144 — Q maximum
    );
    expect(formatHex(encodeSetPeqBand(CHANNEL_INPUT_A, 0, { ...band, q: 0.3, dB: -12 }))).toBe(
      "f0 12 00 05 00 00 00 01 07 d0 00 00 f7", // 2026-09-03_22, line 4229 — Q minimum
    );
  });

  it("encodes the PEQ frequency as raw hertz across the whole range", () => {
    const band = { type: 0x01, q: 0.3, dB: -12, bypassed: false };
    expect(formatHex(encodeSetPeqBand(CHANNEL_INPUT_A, 0, { ...band, frequencyHz: 20000 }))).toBe(
      "f0 12 00 05 00 00 00 01 4e 20 00 00 f7", // 2026-09-03_23, line 777
    );
    expect(formatHex(encodeSetPeqBand(CHANNEL_INPUT_A, 0, { ...band, frequencyHz: 20 }))).toBe(
      "f0 12 00 05 00 00 00 01 00 14 00 00 f7", // 2026-09-03_24, line 676
    );
    expect(formatHex(encodeSetPeqBand(CHANNEL_INPUT_A, 0, { ...band, frequencyHz: 1231 }))).toBe(
      "f0 12 00 05 00 00 00 01 04 cf 00 00 f7", // 2026-09-03_25, line 1376 — the step probe
    );
    expect(() => encodeSetPeqBand(CHANNEL_INPUT_A, 0, { ...band, frequencyHz: 20001 })).toThrow(/outside/);
  });

  it("counts PEQ bands per channel kind, not per device", () => {
    const band = { type: 0x01, frequencyHz: 1000, q: 1, dB: 0, bypassed: false };
    expect(() => encodeSetPeqBand(CHANNEL_INPUT_A, 6, band)).not.toThrow();
    expect(() => encodeSetPeqBand(CHANNEL_INPUT_A, 7, band)).toThrow(/band must be/);
    expect(() => encodeSetPeqBand(CHANNEL_OUTPUT_BASE, 3, band)).not.toThrow();
    expect(() => encodeSetPeqBand(CHANNEL_OUTPUT_BASE, 4, band)).toThrow(/band must be/);
  });

  it("writes an output PEQ band with the input's laws, both ends of every field", () => {
    const out1 = CHANNEL_OUTPUT_BASE;
    const flat = { type: 0x00, frequencyHz: 1000, q: 1, dB: 0, bypassed: false };
    expect(formatHex(encodeSetPeqBand(out1, 0, { ...flat, dB: -12 }))).toBe(
      "f0 12 00 05 02 00 00 00 03 e8 07 00 f7", // 2026-09-26_02, line 1248 — gain stop
    );
    expect(formatHex(encodeSetPeqBand(out1, 0, { ...flat, frequencyHz: 20, dB: -12 }))).toBe(
      "f0 12 00 05 02 00 00 00 00 14 07 00 f7", // 2026-09-26_03, line 3120 — frequency stop
    );
    expect(formatHex(encodeSetPeqBand(out1, 0, { ...flat, frequencyHz: 20, q: 20, dB: -12 }))).toBe(
      "f0 12 00 05 02 00 00 00 00 14 c5 00 f7", // 2026-09-26_04, line 1374 — Q stop
    );
    expect(formatHex(encodeSetPeqBand(out1, 2, { ...flat, frequencyHz: 19990 }))).toBe(
      "f0 12 00 05 02 02 00 00 4e 16 07 18 f7", // 2026-09-26_05, line 1615
    );
    expect(formatHex(encodeSetPeqBand(out1, 2, { ...flat, frequencyHz: 20000 }))).toBe(
      "f0 12 00 05 02 02 00 00 4e 20 07 18 f7", // 2026-09-26_06, line 1128 — frequency stop
    );
    expect(formatHex(encodeSetPeqBand(out1, 2, { ...flat, frequencyHz: 20000, q: 0.3 }))).toBe(
      "f0 12 00 05 02 02 00 00 4e 20 00 18 f7", // 2026-09-26_07, line 1373 — Q stop
    );
    expect(formatHex(encodeSetPeqBand(out1, 2, { ...flat, frequencyHz: 20000, q: 0.3, dB: 12 }))).toBe(
      "f0 12 00 05 02 02 00 00 4e 20 00 30 f7", // 2026-09-26_08, line 812 — gain stop
    );
    expect(formatHex(encodeSetPeqBand(out1, 3, { ...flat, frequencyHz: 1231, q: 2.3, dB: 0.5 }))).toBe(
      "f0 12 00 05 02 03 00 00 04 cf 14 19 f7", // 2026-09-26_11, line 1054 — one gain step
    );
    expect(formatHex(encodeSetPeqBand(out1, 3, { ...flat, frequencyHz: 1231, q: 1.4, dB: 0.5 }))).toBe(
      "f0 12 00 05 02 03 00 00 04 cf 0b 19 f7", // 2026-09-26_21, line 1577 — typed as 1 octave
    );
    expect(formatHex(encodeSetPeqBand(out1, 1, { ...flat, dB: -0.5 }))).toBe(
      "f0 12 00 05 02 01 00 00 03 e8 07 17 f7", // 2026-09-26_12, line 884
    );
  });

  it("addresses outputs 2…6 by channel byte, one band each", () => {
    const flat = { type: 0x00, q: 1, dB: 0, bypassed: false };
    expect(formatHex(encodeSetPeqBand(CHANNEL_OUTPUT_BASE + 1, 0, { ...flat, frequencyHz: 2222 }))).toBe(
      "f0 12 00 05 03 00 00 00 08 ae 07 18 f7", // 2026-09-26_13, line 1144
    );
    expect(formatHex(encodeSetPeqBand(CHANNEL_OUTPUT_BASE + 2, 1, { ...flat, frequencyHz: 3333 }))).toBe(
      "f0 12 00 05 04 01 00 00 0d 05 07 18 f7", // 2026-09-26_14, line 1196
    );
    expect(formatHex(encodeSetPeqBand(CHANNEL_OUTPUT_BASE + 3, 2, { ...flat, frequencyHz: 4444 }))).toBe(
      "f0 12 00 05 05 02 00 00 11 5c 07 18 f7", // 2026-09-26_15, line 698
    );
    expect(formatHex(encodeSetPeqBand(CHANNEL_OUTPUT_BASE + 4, 3, { ...flat, frequencyHz: 5555 }))).toBe(
      "f0 12 00 05 06 03 00 00 15 b3 07 18 f7", // 2026-09-26_16, line 756
    );
    expect(formatHex(encodeSetPeqBand(CHANNEL_OUTPUT_BASE + 5, 0, { ...flat, frequencyHz: 6666 }))).toBe(
      "f0 12 00 05 07 00 00 00 1a 0a 07 18 f7", // 2026-09-26_17, line 706
    );
  });

  it("carries the band bypass at payload offset 2, the band's values unchanged", () => {
    const band2 = { type: 0x00, frequencyHz: 1000, q: 1, dB: -0.5, bypassed: true };
    expect(formatHex(encodeSetPeqBand(CHANNEL_OUTPUT_BASE, 1, band2))).toBe(
      "f0 12 00 05 02 01 01 00 03 e8 07 17 f7", // 2026-09-26_19, line 820 — on
    );
    expect(formatHex(encodeSetPeqBand(CHANNEL_OUTPUT_BASE, 1, { ...band2, bypassed: false }))).toBe(
      "f0 12 00 05 02 01 00 00 03 e8 07 17 f7", // 2026-09-26_23, line 890 — off
    );
    const out2band4 = { type: 0x00, frequencyHz: 1000, q: 1, dB: 0, bypassed: true };
    expect(formatHex(encodeSetPeqBand(CHANNEL_OUTPUT_BASE + 1, 3, out2band4))).toBe(
      "f0 12 00 05 03 03 01 00 03 e8 07 18 f7", // 2026-09-26_20, line 1017
    );
  });

  it("routes an output and switches an input's Sel EQ", () => {
    expect(formatHex(encodeSetOutputSource(CHANNEL_OUTPUT_BASE + 2, OUTPUT_SOURCE.inputB))).toBe(
      "f0 12 00 08 04 00 00 00 00 00 00 01 f7", // 2026-09-03_16, line 1215 — output 3 from input B
    );
    expect(formatHex(encodeSetEqMode(CHANNEL_INPUT_A, EQ_MODE.peq7))).toBe(
      "f0 12 00 25 00 00 00 00 00 00 00 01 f7", // 2026-09-03_18, line 2532
    );
    // Neither parameter exists on the other kind of channel, and the encoder says so rather than
    // producing a frame the tool would never send.
    expect(() => encodeSetOutputSource(CHANNEL_INPUT_A, OUTPUT_SOURCE.inputB)).toThrow(/only outputs/);
    expect(() => encodeSetEqMode(CHANNEL_OUTPUT_BASE, EQ_MODE.peq7)).toThrow(/only inputs/);
  });
});
