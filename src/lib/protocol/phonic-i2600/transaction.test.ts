/**
 * Golden tests for the request/response interpretation. Every pair below is quoted from a capture
 * with its line numbers; the assertions are the statements marked `verified` or `probable` in
 * protocol/.
 */

import { describe, expect, it } from "vitest";
import { formatHex, parseHex } from "../hex.ts";
import { decodeFrame, type Frame } from "./frame.ts";
import { encodeRecallPreset, encodeWriteByte } from "./commands.ts";
import { decodeTransaction } from "./transaction.ts";

function frame(hex: string): Frame {
  const result = decodeFrame(parseHex(hex));
  if (!result.ok) throw new Error(result.error.message);
  return result.value;
}

function pair(request: string, response: string) {
  return decodeTransaction(frame(request), frame(response));
}

describe("0x00 hello", () => {
  it("reads the device's answer, which the request did not contain", () => {
    // 2026-09-01_01_inital_connect.log, lines 9/10. The request has 0x00 there, so 0x12 is an answer.
    const result = pair("f0 12 00 00 00 00 00 00 00 00 00 00 f7", "f0 12 00 00 12 00 00 00 00 00 00 00 f7");
    expect(result.ok && result.value).toEqual({ kind: "hello", answer: 0x12 });
  });
});

describe("0x17 read", () => {
  it("takes the address from the request and the data from the response", () => {
    // 2026-09-01_01_inital_connect.log, lines 17/18.
    const result = pair("f0 12 00 17 00 34 04 00 00 00 00 00 f7", "f0 12 00 17 09 08 07 06 00 00 00 00 f7");
    expect(result.ok).toBe(true);
    if (!result.ok || result.value.kind !== "read") return;
    expect(result.value.address).toBe(0x0034);
    expect(result.value.count).toBe(4);
    expect(formatHex(result.value.data)).toBe("09 08 07 06");
  });

  it("takes only `count` bytes — the rest of the response is the request's own tail", () => {
    // 2026-09-01_01_inital_connect.log, lines 19/20: 1 byte at 0x053f. The `3f 01` in the response is
    // the request's address-low and count byte, which the device did not overwrite. This is the trap
    // in the whole protocol: a fixed-width read here invents two values that look like data.
    const result = pair("f0 12 00 17 05 3f 01 00 00 00 00 00 f7", "f0 12 00 17 00 3f 01 00 00 00 00 00 f7");
    expect(result.ok).toBe(true);
    if (!result.ok || result.value.kind !== "read") return;
    expect(result.value.address).toBe(0x053f);
    expect(formatHex(result.value.data)).toBe("00");
  });

  it("reads an address whose low byte is f0 without losing the frame", () => {
    const result = pair("f0 12 00 17 00 f0 04 00 00 00 00 00 f7", "f0 12 00 17 01 02 03 04 00 00 00 00 f7");
    expect(result.ok && result.value.kind === "read" && result.value.address).toBe(0x00f0);
  });

  it("refuses a count the payload cannot hold instead of reading past it", () => {
    const result = pair("f0 12 00 17 00 40 09 00 00 00 00 00 f7", "f0 12 00 17 01 02 03 04 05 06 07 08 f7");
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.code).toBe("read-count-out-of-range");
  });
});

describe("0x13 poll — the 8-channel meter block", () => {
  it("decodes four big-endian words and numbers them from the selector", () => {
    // 2026-09-02_02_level_status.log, lines 9/10: −10 dBFS sine on input 1, routed to output 1.
    const result = pair("f0 12 00 13 00 00 00 00 00 00 00 00 f7", "f0 00 00 13 07 86 00 00 07 2e 00 00 f7");
    expect(result.ok).toBe(true);
    if (!result.ok || result.value.kind !== "poll") return;
    expect(result.value.base).toBe(0);
    expect(result.value.levels).toEqual([
      { channel: 0, raw: 0x0786 },
      { channel: 1, raw: 0x0000 },
      { channel: 2, raw: 0x072e },
      { channel: 3, raw: 0x0000 },
    ]);
  });

  it("numbers the second selector's answer as channels 4…7", () => {
    const result = pair("f0 12 00 13 04 00 00 00 00 00 00 00 f7", "f0 00 00 13 05 f1 00 00 05 b2 00 00 f7");
    expect(result.ok).toBe(true);
    if (!result.ok || result.value.kind !== "poll") return;
    expect(result.value.levels.map((level) => level.channel)).toEqual([4, 5, 6, 7]);
    expect(result.value.levels[0]?.raw).toBe(0x05f1);
  });

  it("keeps a zero reading as zero rather than turning it into a level", () => {
    const result = pair("f0 12 00 13 04 00 00 00 00 00 00 00 f7", "f0 00 00 13 00 00 00 00 00 00 00 00 f7");
    expect(result.ok && result.value.kind === "poll" && result.value.levels.every((level) => level.raw === 0)).toBe(
      true,
    );
  });

  it("reads which outputs' compressor or limiter acts from byte 1, whichever channels were asked for", () => {
    const acting = (request: string, byte: string): number[] => {
      const result = pair(request, `f0 ${byte} 00 13 00 00 00 00 00 00 00 00 f7`);
      return result.ok && result.value.kind === "poll" ? result.value.acting.flatMap((on, n) => (on ? [n + 1] : [])) : [];
    };
    const first = "f0 12 00 13 00 00 00 00 00 00 00 00 f7";
    const second = "f0 12 00 13 04 00 00 00 00 00 00 00 f7";
    // 2026-12-26_20 (limiter), _26 (compressor), _34, _36, _38, _41, _43: one output added at a time
    for (const [byte, outputs] of [["01", [1]], ["05", [1, 3]], ["15", [1, 3, 5]], ["35", [1, 3, 5, 6]], ["37", [1, 2, 3, 5, 6]], ["3f", [1, 2, 3, 4, 5, 6]]] as const) {
      expect(acting(first, byte)).toEqual(outputs);
      expect(acting(second, byte)).toEqual(outputs);
    }
  });

  it("reads clipping per channel from byte 2, inputs first", () => {
    // 2026-12-26_03_webapp_acceptance_run_via_com1.log, line 13065: outputs 2 and 4 clip; both also compress or limit
    const result = pair("f0 12 00 13 00 00 00 00 00 00 00 00 f7", "f0 0a 28 13 00 00 35 68 00 00 50 52 f7");
    expect(result.ok && result.value).toMatchObject({ acting: [false, true, false, true, false, false], clipping: [false, false, false, true, false, true, false, false] });
  });

  it("refuses a selector that was never captured", () => {
    // Whether 0x08 returns channels 8…11 is untested, and this device has eight metered channels.
    const result = pair("f0 12 00 13 08 00 00 00 00 00 00 00 f7", "f0 00 00 13 00 00 00 00 00 00 00 00 f7");
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.code).toBe("poll-selector-unknown");
  });
});

describe("0x05 set PEQ band — the output band and its bypass", () => {
  it("decodes an output band with the bypass flag set", () => {
    // 2026-09-26_19_out1_peq_b2_bypass_off_to_on.log, line 820; the echo is the next rx line.
    const request = "f0 12 00 05 02 01 01 00 03 e8 07 17 f7";
    const result = pair(request, request);
    expect(result.ok && result.value).toEqual({
      kind: "set-peq-band",
      channel: 0x02,
      band: 1,
      type: 0x00,
      frequencyHz: 1000,
      q: 1,
      dB: -0.5,
      bypassed: true,
      acknowledged: true,
    });
  });

  it("decodes both frequency and Q stops of an output band", () => {
    // 2026-09-26_03, line 3120 (20 Hz) and 2026-09-26_07, line 1373 (20000 Hz, Q 0.3).
    const low = pair("f0 12 00 05 02 00 00 00 00 14 07 00 f7", "f0 12 00 05 02 00 00 00 00 14 07 00 f7");
    expect(low.ok && low.value.kind === "set-peq-band" && [low.value.frequencyHz, low.value.dB]).toEqual([20, -12]);
    const high = pair("f0 12 00 05 02 02 00 00 4e 20 00 18 f7", "f0 12 00 05 02 02 00 00 4e 20 00 18 f7");
    expect(high.ok && high.value.kind === "set-peq-band" && [high.value.frequencyHz, high.value.q]).toEqual([20000, 0.3]);
  });

  it("refuses a bypass byte that was never observed", () => {
    // A variation of 2026-09-26_19 line 820 with offset 2 = 02 — never sent by the tool.
    const request = "f0 12 00 05 02 01 02 00 03 e8 07 17 f7";
    const result = pair(request, request);
    expect(!result.ok && result.error.code).toBe("peq-bypass-out-of-range");
  });
});

describe("0x09 set mute", () => {
  const request = "f0 12 00 09 04 00 00 00 00 00 00 01 f7";

  it("reads channel and value, and takes the verbatim echo as the ACK", () => {
    // 2026-09-02_04_routing_changed.log, line 573: mute output 3 = channel 4.
    const result = pair(request, request);
    expect(result.ok && result.value).toEqual({ kind: "set-mute", channel: 4, muted: true, acknowledged: true });
  });

  it("reads 0x00 as unmuted — mute is 1", () => {
    // Line 503 of the same capture, the unmute that preceded it.
    const unmute = "f0 12 00 09 04 00 00 00 00 00 00 00 f7";
    const result = pair(unmute, unmute);
    expect(result.ok && result.value).toEqual({ kind: "set-mute", channel: 4, muted: false, acknowledged: true });
  });

  it("does not claim an ACK when the response is not the request", () => {
    const other = "f0 12 00 09 04 00 00 00 00 00 00 00 f7";
    const result = pair(request, other);
    expect(result.ok && result.value.kind === "set-mute" && result.value.acknowledged).toBe(false);
  });

  it("refuses a value byte that was never observed", () => {
    const result = pair("f0 12 00 09 04 00 00 00 00 00 00 02 f7", "f0 12 00 09 04 00 00 00 00 00 00 02 f7");
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.code).toBe("mute-value-unknown");
  });

  it("carries an input channel too — bit 0 is input A", () => {
    // 2026-09-13_47_in_a_mute_on.log, line 673. The first mute this project ever wrote to an input;
    // the closing connect read 0x027a as f0 -> f3 together with input B (`_49`).
    const muteInA = "f0 12 00 09 00 00 00 00 00 00 00 01 f7";
    const result = pair(muteInA, muteInA);
    expect(result.ok && result.value).toEqual({ kind: "set-mute", channel: 0, muted: true, acknowledged: true });
  });

  it("carries input B as channel 1", () => {
    // 2026-09-13_48_in_b_mute_on.log, line 522.
    const muteInB = "f0 12 00 09 01 00 00 00 00 00 00 01 f7";
    const result = pair(muteInB, muteInB);
    expect(result.ok && result.value).toEqual({ kind: "set-mute", channel: 1, muted: true, acknowledged: true });
  });
});

describe("what is refused outright", () => {
  it("does not interpret a command no capture has shown", () => {
    // This used `0x21` until 2026-09-13, when `0x21` turned up nine times in the wizard's downloads.
    // `0x22` replaces it and the point is unchanged: a byte nobody has captured is refused, however
    // plausible the payload beside it looks.
    const result = pair("f0 12 00 22 03 12 00 c8 00 00 00 00 f7", "f0 12 00 22 03 12 00 c8 00 00 00 00 f7");
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.code).toBe("unknown-command");
  });

  it("does not pair a response with a request of a different command", () => {
    const result = pair("f0 12 00 17 00 34 04 00 00 00 00 00 f7", "f0 00 00 13 07 86 00 00 07 2e 00 00 f7");
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.code).toBe("command-mismatch");
  });
});

describe("0x1b recall preset — 2026-09-27_89, read back in _91", () => {
  it("carries the 0-based slot index; the device loads the slot", () => {
    // Recall of slot 02 after the working out 1 gain had been set back to 0 dB (_87): the closing
    // connect read 0x0111 = fa again (-15 dB, the stored value) — nothing but the recall wrote it.
    const result = pair("f0 12 00 1b 01 00 00 00 00 00 00 00 f7", "f0 12 00 1b 01 00 00 00 00 00 00 00 f7");
    expect(result.ok).toBe(true);
    if (!result.ok || result.value.kind !== "recall-preset") return;
    expect(result.value.index).toBe(1);
    expect(result.value.acknowledged).toBe(true);
    expect(formatHex(encodeRecallPreset(1))).toBe("f0 12 00 1b 01 00 00 00 00 00 00 00 f7");
  });
});

describe("0x18 store preset — 2026-09-27_84", () => {
  it("is the working image copied to the slot, plus the name twice and the slot index", () => {
    // First block of the 153: working 0x0040 (input A source, gain 01 90, delay) to slot 02 at 0x0540.
    const first = pair("f0 12 00 18 05 40 04 00 01 90 00 00 f7", "f0 12 00 18 05 40 04 00 01 90 00 00 f7");
    expect(first.ok && first.value.kind === "write-memory" && first.value.address).toBe(0x0540);
    const name = pair("f0 12 00 18 07 60 04 52 45 54 45 00 f7", "f0 12 00 18 07 60 04 52 45 54 45 00 f7");
    expect(name.ok && name.value.kind === "write-memory" && formatHex(name.value.data)).toBe("52 45 54 45");
    const index = pair("f0 12 00 18 00 1f 01 01 00 00 00 00 f7", "f0 12 00 18 00 1f 01 01 00 00 00 00 f7");
    expect(index.ok && index.value.kind === "write-memory" && index.value.address).toBe(0x001f);
  });
});

describe("0x11 write byte — Copy IN, 2026-09-27_66, _71, _74, read back in _76", () => {
  it("reads the address big-endian from offsets 0-1 and the value from offset 4", () => {
    // 2026-09-27_74, line 473: input B PEQ band 1 gain (record B +0x27) to raw 0x25, input A's value.
    // The read-back moved 0x00cf 18 -> 25 and nothing else wrote there (_76 against _68).
    const result = pair("f0 12 00 11 00 cf 00 00 25 00 00 00 f7", "f0 12 00 11 00 cf 00 00 25 00 00 00 f7");
    expect(result.ok).toBe(true);
    if (!result.ok || result.value.kind !== "write-byte") return;
    expect(result.value.address).toBe(0x00cf);
    expect(result.value.value).toBe(0x25);
    expect(result.value.acknowledged).toBe(true);
    expect(formatHex(encodeWriteByte(0x00cf, 0x25))).toBe("f0 12 00 11 00 cf 00 00 25 00 00 00 f7");
  });

  it("covers the unselected EQ block, byte by byte — _66 lines 465/533, _71 lines 452/480", () => {
    expect(formatHex(encodeWriteByte(0x00cb, 0x01))).toBe("f0 12 00 11 00 cb 00 00 01 00 00 00 f7");
    expect(formatHex(encodeWriteByte(0x00ed, 0x18))).toBe("f0 12 00 11 00 ed 00 00 18 00 00 00 f7");
    expect(formatHex(encodeWriteByte(0x00bc, 0x18))).toBe("f0 12 00 11 00 bc 00 00 18 00 00 00 f7");
    expect(formatHex(encodeWriteByte(0x00ca, 0x18))).toBe("f0 12 00 11 00 ca 00 00 18 00 00 00 f7");
  });

  it("is also what LOCK sends — 0x0017 to 01 and back, 2026-09-28_22 line 335, _27 line 351", () => {
    // Read back as 01 in _26 (1 of 679 changed against _21) and as 00 in _32.
    const on = pair("f0 12 00 11 00 17 00 00 01 00 00 00 f7", "f0 12 00 11 00 17 00 00 01 00 00 00 f7");
    expect(on.ok && on.value.kind === "write-byte" && on.value.address).toBe(0x0017);
    expect(on.ok && on.value.kind === "write-byte" && on.value.value).toBe(0x01);
    expect(formatHex(encodeWriteByte(0x0017, 0x01))).toBe("f0 12 00 11 00 17 00 00 01 00 00 00 f7");
    expect(formatHex(encodeWriteByte(0x0017, 0x00))).toBe("f0 12 00 11 00 17 00 00 00 00 00 00 f7");
  });

  it("carries the password and the system lock — 2026-09-28_57 line 10, _61 line 10, _68 line 10", () => {
    // New password 123456: digit 1 → raw 02 at 0x0018 (… digit 6 → 07 at 0x001d), read back in _65.
    const digit = pair("f0 12 00 11 00 18 00 00 02 00 00 00 f7", "f0 12 00 11 00 18 00 00 02 00 00 00 f7");
    expect(digit.ok && digit.value.kind === "write-byte" && digit.value.address).toBe(0x0018);
    expect(digit.ok && digit.value.kind === "write-byte" && digit.value.value).toBe(0x02);
    expect(formatHex(encodeWriteByte(0x0016, 0x01))).toBe("f0 12 00 11 00 16 00 00 01 00 00 00 f7");
    expect(formatHex(encodeWriteByte(0x0016, 0x00))).toBe("f0 12 00 11 00 16 00 00 00 00 00 00 f7");
  });

  it("refuses a frame whose unobserved bytes are not zero", () => {
    const result = pair("f0 12 00 11 00 cf 01 00 25 00 00 00 f7", "f0 12 00 11 00 cf 01 00 25 00 00 00 f7");
    expect(result.ok).toBe(false);
  });
});

describe("0x18 write memory", () => {
  it("reads the address big-endian and hands the block back as bytes", () => {
    // 2026-09-13_03_wizard_load_unchanged.log, lines 5376/5377 — the first block of a wizard
    // template load, writing input record A's `+0x00`…`+0x03`: input source `00` = Analog, then the
    // gain's two bytes `01 90` = 400 = 0.0 dB, then the first delay byte.
    const result = pair("f0 12 00 18 00 40 04 00 01 90 00 00 f7", "f0 12 00 18 00 40 04 00 01 90 00 00 f7");
    expect(result.ok).toBe(true);
    if (!result.ok || result.value.kind !== "write-memory") return;
    expect(result.value.address).toBe(0x0040);
    expect(result.value.count).toBe(4);
    expect(formatHex(result.value.data)).toBe("00 01 90 00");
    expect(result.value.acknowledged).toBe(true);
  });

  it("carries four unrelated parameters in one block, which is why it decodes to bytes", () => {
    // Same capture, lines 5660/5661 — the block at 0x0278 holds the `EQ Byp` bitmask, the input
    // mode, the mute bitmask and the tone generator's frequency index, one byte each. No parameter
    // reading of a `0x18` frame is possible without the memory map, and the map is incomplete.
    const result = pair("f0 12 00 18 02 78 04 00 01 fc 08 00 f7", "f0 12 00 18 02 78 04 00 01 fc 08 00 f7");
    expect(result.ok).toBe(true);
    if (!result.ok || result.value.kind !== "write-memory") return;
    expect(result.value.address).toBe(0x0278);
    expect(formatHex(result.value.data)).toBe("00 01 fc 08");
  });
});

describe("0x21 after a download", () => {
  it("decodes without claiming to know what it does", () => {
    // 2026-09-13_03_wizard_load_unchanged.log, lines 5664/5665 — directly after the last `0x18`.
    const result = pair("f0 12 00 21 00 00 00 00 00 00 00 00 f7", "f0 12 00 21 00 00 00 00 00 00 00 00 f7");
    expect(result.ok && result.value).toEqual({ kind: "unknown-21", acknowledged: true });
  });
});

describe("0x20 beside a tone generator write", () => {
  it("hands back the one field that is not constant, and nothing more", () => {
    // 2026-09-13_12_in_tone_generator_frequency_change.log, lines 1039/1040. The value took
    // 0x01aa…0x01ad across the four frames of the burst and was byte-identical in `_13` and `_14`,
    // across two frequencies and two levels — so it carries neither of them.
    const result = pair("f0 12 00 20 02 00 01 ac 00 01 00 00 f7", "f0 12 00 20 02 00 01 ac 00 01 00 00 f7");
    expect(result.ok && result.value).toEqual({ kind: "unknown-20", value: 0x01ac, acknowledged: true });
  });
});

describe("0x2a set tone generator", () => {
  it("reads the frequency as an index into the GEQ centre ladder", () => {
    // 2026-09-13_12_in_tone_generator_frequency_change.log, lines 1043/1044 — the tool displayed
    // `16 kHz`, which is entry 14 of the dropdown counted from zero.
    const result = pair("f0 12 00 2a 00 00 00 00 00 00 0e 00 f7", "f0 12 00 2a 00 00 00 00 00 00 0e 00 f7");
    expect(result.ok).toBe(true);
    if (!result.ok || result.value.kind !== "set-tone-generator") return;
    expect(result.value.frequencyIndex).toBe(14);
    expect(result.value.frequencyHz).toBe(16000);
    expect(result.value.levelDb).toBe(-30);
  });

  it("carries the level in the same frame — one control moved, both values sent", () => {
    // 2026-09-13_14_in_tone_generator_level_one_step.log, lines 768/769. Only the level was
    // stepped, from `-30 dB` to `-29 dB`; the frequency rode along unchanged at `10kHz`.
    const result = pair("f0 12 00 2a 00 00 00 00 00 00 0d 01 f7", "f0 12 00 2a 00 00 00 00 00 00 0d 01 f7");
    expect(result.ok).toBe(true);
    if (!result.ok || result.value.kind !== "set-tone-generator") return;
    expect(result.value.frequencyHz).toBe(10000);
    expect(result.value.levelDb).toBe(-29);
  });

  it("refuses an index the dropdown does not have", () => {
    const result = pair("f0 12 00 2a 00 00 00 00 00 00 0f 00 f7", "f0 12 00 2a 00 00 00 00 00 00 0f 00 f7");
    expect(result.ok).toBe(false);
    expect(!result.ok && result.error.code).toBe("tone-generator-frequency-unknown");
  });

  it("reads the upper stop as 0 dB — the generator attenuates and never amplifies", () => {
    // 2026-09-13_40_in_tone_generator_level_upper_stop.log, line 1101. The field's right button was
    // held to its stop; thirty frames carried raw 1..30 gapless and the display ended at `0`.
    const result = pair("f0 12 00 2a 00 00 00 00 00 00 08 1e f7", "f0 12 00 2a 00 00 00 00 00 00 08 1e f7");
    expect(result.ok).toBe(true);
    if (!result.ok || result.value.kind !== "set-tone-generator") return;
    expect(result.value.frequencyHz).toBe(1000);
    expect(result.value.levelDb).toBe(0);
  });

  it("refuses a level above the upper stop", () => {
    // raw 31 is one past the measured end. It was accepted until 2026-09-13, when `rawMax` still
    // carried the placeholder 60 that assumed a symmetric ±30 dB range.
    const result = pair("f0 12 00 2a 00 00 00 00 00 00 08 1f f7", "f0 12 00 2a 00 00 00 00 00 00 08 1f f7");
    expect(result.ok).toBe(false);
    expect(!result.ok && result.error.code).toBe("tone-generator-level-out-of-range");
  });
});

describe("0x53 digital input query", () => {
  it("takes the three answer bytes from the response and names none of them", () => {
    // 2026-09-13_05_wizard_source_analog_to_digital.log, lines 2033/2034. The request has zeros
    // there; the device fills them. What they mean is unknown, so they are handed back raw.
    const result = pair("f0 12 00 53 03 00 00 00 00 00 00 00 f7", "f0 12 00 53 03 00 00 00 00 02 01 88 f7");
    expect(result.ok).toBe(true);
    if (!result.ok || result.value.kind !== "digital-input-query") return;
    expect(formatHex(result.value.answer)).toBe("02 01 88");
  });
});

describe("the input mode changes how many frames a fader emits", () => {
  it("decodes both halves of a Stereo pair as the same band at the same value", () => {
    // 2026-09-13_07_in_a_geq_band1_0_to_plus6.log, lines 1907 and 1909 — the last pair of the drag.
    // With 0x0279 = 01 the tool writes input A and then input B for one fader; in `Dual Mono` the
    // same control emitted a single channel-0 frame (2026-09-03_02, `_05`, `_06`). Nothing about
    // the frame says so: the coupling lives in how many frames go out.
    const a = pair("f0 12 00 05 00 00 00 00 00 00 00 24 f7", "f0 12 00 05 00 00 00 00 00 00 00 24 f7");
    const b = pair("f0 12 00 05 01 00 00 00 00 00 00 24 f7", "f0 12 00 05 01 00 00 00 00 00 00 24 f7");
    expect(a.ok && a.value).toEqual({ kind: "set-geq-band", channel: 0, band: 0, dB: 6, raw: 0x24, acknowledged: true });
    expect(b.ok && b.value).toEqual({ kind: "set-geq-band", channel: 1, band: 0, dB: 6, raw: 0x24, acknowledged: true });
  });
});

describe("0x08 is one command with two meanings", () => {
  it("reads a matrix source on an output channel", () => {
    // 2026-09-03_16_out3_source_ina_to_inb.log, line 1215 — output 3 from input B.
    const result = pair("f0 12 00 08 04 00 00 00 00 00 00 01 f7", "f0 12 00 08 04 00 00 00 00 00 00 01 f7");
    expect(result.ok).toBe(true);
    if (!result.ok || result.value.kind !== "set-output-source") return;
    expect(result.value.channel).toBe(4);
    expect(result.value.source).toBe(1);
  });

  it("reads an input source on an input channel — the same command, a different enum", () => {
    // 2026-09-13_26_in_source_analog_to_tone_generator_via_tool.log — input A to the tone generator.
    // Value 0x03 is out of range for the matrix enum, which is exactly why the branch splits on the
    // channel kind before it range-checks: the old `setOutputSource` reading would have refused a
    // frame the tool really sent.
    const result = pair("f0 12 00 08 00 00 00 00 00 00 00 03 f7", "f0 12 00 08 00 00 00 00 00 00 00 03 f7");
    expect(result.ok).toBe(true);
    if (!result.ok || result.value.kind !== "set-input-source") return;
    expect(result.value.channel).toBe(0);
    expect(result.value.label).toBe("Tone Generator");
  });

  it("reads the input source the tool falls back to when Digital AES/EBU is refused", () => {
    // 2026-09-13_32_in_source_analog_to_digital_aes_rejected.log, line 2214 — 1.09 s after the tool
    // wrote 0x01 and the device answered a 0x53 query it did not like.
    const result = pair("f0 12 00 08 00 00 00 00 00 00 00 00 f7", "f0 12 00 08 00 00 00 00 00 00 00 00 f7");
    expect(result.ok && result.value.kind === "set-input-source" && result.value.label).toBe("Analog");
  });
});

describe("0x15 set input mode", () => {
  it("reads both values, each from its own capture", () => {
    // 2026-09-13_19_in_mode_dual_mono_to_stereo.log and _20_in_mode_stereo_to_dual_mono.log.
    const stereo = pair("f0 12 00 15 01 00 00 00 00 00 00 00 f7", "f0 12 00 15 01 00 00 00 00 00 00 00 f7");
    const dual = pair("f0 12 00 15 00 00 00 00 00 00 00 00 f7", "f0 12 00 15 00 00 00 00 00 00 00 00 f7");
    expect(stereo.ok && stereo.value).toEqual({ kind: "set-input-mode", stereo: true, acknowledged: true });
    expect(dual.ok && dual.value).toEqual({ kind: "set-input-mode", stereo: false, acknowledged: true });
  });

  it("refuses a mode byte nobody has sent", () => {
    const result = pair("f0 12 00 15 02 00 00 00 00 00 00 00 f7", "f0 12 00 15 02 00 00 00 00 00 00 00 f7");
    expect(!result.ok && result.error.code).toBe("input-mode-unknown");
  });
});

describe("0x53 has a selector", () => {
  it("keeps the selector and the answer apart", () => {
    // The repeating poll (2026-09-13_05, lines 2033/2034) and the single check the tool makes before
    // accepting Digital AES/EBU (_32, line 2188). The device answers each differently, so reading the
    // answer without the selector would have made the two look like a status change.
    const poll = pair("f0 12 00 53 03 00 00 00 00 00 00 00 f7", "f0 12 00 53 03 00 00 00 00 02 01 88 f7");
    const check = pair("f0 12 00 53 00 00 00 00 00 00 00 00 f7", "f0 12 00 53 00 00 00 00 00 00 00 88 f7");
    expect(poll.ok && poll.value.kind === "digital-input-query" && poll.value.selector).toBe(0x03);
    expect(poll.ok && poll.value.kind === "digital-input-query" && formatHex(poll.value.answer)).toBe("02 01 88");
    expect(check.ok && check.value.kind === "digital-input-query" && check.value.selector).toBe(0x00);
    expect(check.ok && check.value.kind === "digital-input-query" && formatHex(check.value.answer)).toBe("00 00 88");
  });
});
