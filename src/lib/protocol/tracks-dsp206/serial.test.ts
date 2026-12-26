/**
 * Golden tests for the DSP 206 RS-232 remote-control set: each request built by `encodeSerial` equals
 * the bytes the rig host sent on the direct port, and each answer the unit gave reads as stated in
 * frames.md, "RS-232 remote-control set". Fixtures are the capture's `inj-dev` line and the `inj-rx`
 * bytes after it (one read may split them), cited by capture and line; captures are under
 * captures/.
 */

import { describe, expect, it } from "vitest";
import { formatHex, parseHex } from "../hex.ts";
import { decodeSerialAnswer, encodeSerial, type SerialAnswer, type SerialRequest } from "./serial.ts";

/** [request, its bytes as sent, the answer bytes, what they read as, capture, line of the request]. */
const GOLDEN: readonly (readonly [SerialRequest, string, string, SerialAnswer, string, number])[] = [
  [{ kind: "getPreset" }, "7b 7d 01 4a 00 00 00 7d 7b", "00", { kind: "preset", slot: 0 }, "2026-10-01_445", 115],
  [{ kind: "getMute", side: "out", channel: 0 }, "7b 7d 01 49 01 00 00 7d 7b", "01 00 00", { kind: "mute", side: "out", channel: 0, on: false }, "2026-10-01_448", 118],
  [{ kind: "getMute", side: "in", channel: 1 }, "7b 7d 01 49 00 01 00 7d 7b", "00 01 00", { kind: "mute", side: "in", channel: 1, on: false }, "2026-10-01_449", 113],
  [{ kind: "mute", side: "out", channel: 0, on: true }, "7b 7d 01 42 01 00 01 7d 7b", "4f 4b", { kind: "ok" }, "2026-10-01_450", 118],
  [{ kind: "getMute", side: "out", channel: 0 }, "7b 7d 01 49 01 00 00 7d 7b", "01 00 01", { kind: "mute", side: "out", channel: 0, on: true }, "2026-10-01_451", 118],
  [{ kind: "gainStep", side: "in", channel: 0, down: false }, "7b 7d 01 41 00 00 00 7d 7b", "4f 4b", { kind: "ok" }, "2026-10-01_452", 117],
  [{ kind: "getGain", side: "in", channel: 0 }, "7b 7d 01 48 00 00 00 7d 7b", "01 1d", { kind: "gain", raw: 285 }, "2026-10-01_453", 118],
  [{ kind: "gainStep", side: "in", channel: 0, down: true }, "7b 7d 01 41 00 00 01 7d 7b", "4f 4b", { kind: "ok" }, "2026-10-01_454", 118],
  [{ kind: "getGain", side: "in", channel: 0 }, "7b 7d 01 48 00 00 00 7d 7b", "01 18", { kind: "gain", raw: 280 }, "2026-10-01_455", 116],
  [{ kind: "inputVolume", channel: 1, raw: 270 }, "7b 7d 01 44 01 01 0e 7d 7b", "4f 4b", { kind: "ok" }, "2026-10-01_456", 118],
  [{ kind: "outputVolume", channel: 1, raw: 250 }, "7b 7d 01 45 01 00 fa 7d 7b", "4f 4b", { kind: "ok" }, "2026-10-01_457", 118],
  [{ kind: "getGain", side: "out", channel: 5 }, "7b 7d 01 48 01 05 00 7d 7b", "01 18", { kind: "gain", raw: 280 }, "2026-10-01_460", 114],
  [{ kind: "loadPreset", slot: 2 }, "7b 7d 01 43 01 01 00 7d 7b", "4f 4b", { kind: "ok" }, "2026-10-01_463", 113],
  [{ kind: "getPreset" }, "7b 7d 01 4a 00 00 00 7d 7b", "02", { kind: "preset", slot: 2 }, "2026-10-01_464", 118],
  [{ kind: "loadPreset", slot: 0 }, "7b 7d 01 43 00 00 00 7d 7b", "4f 4b", { kind: "ok" }, "2026-10-01_469", 117],
  [{ kind: "getPreset" }, "7b 7d 01 4a 00 00 00 7d 7b", "00", { kind: "preset", slot: 0 }, "2026-10-01_472", 46],
  [{ kind: "outputVolume", channel: 2, raw: 250 }, "7b 7d 01 45 02 00 fa 7d 7b", "4f 4b", { kind: "ok" }, "2026-10-01_473", 15],
  [{ kind: "getGain", side: "out", channel: 2 }, "7b 7d 01 48 01 02 00 7d 7b", "00 fa", { kind: "gain", raw: 250 }, "2026-10-01_474", 16],
  [{ kind: "outputVolume", channel: 2, raw: 280 }, "7b 7d 01 45 02 01 18 7d 7b", "4f 4b", { kind: "ok" }, "2026-10-01_478", 113],
];

describe("the RS-232 set, against the direct-port lines it came from", () => {
  for (const [request, sent, answer, reads, capture, line] of GOLDEN) {
    it(`${request.kind} ${sent} → ${answer} — ${capture}, line ${line}`, () => {
      expect(formatHex(encodeSerial(request))).toBe(sent);
      expect(decodeSerialAnswer(request, parseHex(answer))).toEqual({ ok: true, value: reads });
    });
  }
});

describe("what the unit leaves unanswered, and what the codec refuses", () => {
  it("another device address — 2026-10-01_458, line 118, no answer", () => {
    expect(formatHex(encodeSerial({ kind: "getPreset" }, 2))).toBe("7b 7d 02 4a 00 00 00 7d 7b");
  });

  it("an input channel beyond the unit's two is refused before sending — 2026-10-01_459 left it unanswered", () => {
    expect(() => encodeSerial({ kind: "getGain", side: "in", channel: 2 })).toThrow(/outside 0…1/);
    expect(() => encodeSerial({ kind: "getGain", side: "out", channel: 6 })).toThrow(/outside 0…5/);
  });

  it("a get-mute echo naming another channel, and an answer of the wrong length", () => {
    expect(decodeSerialAnswer({ kind: "getMute", side: "out", channel: 1 }, parseHex("01 00 00"))).toMatchObject({ ok: false, error: { code: "answer-unexpected" } });
    expect(decodeSerialAnswer({ kind: "getGain", side: "in", channel: 0 }, parseHex("01"))).toMatchObject({ ok: false, error: { code: "answer-unexpected" } });
  });
});
