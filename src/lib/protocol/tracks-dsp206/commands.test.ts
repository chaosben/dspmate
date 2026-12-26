/**
 * Golden tests for the DSP 206 requests: one frame per request kind, cut from the capture and line
 * cited beside it, decoded to the fields frames.md states and encoded back to the same
 * bytes. Re-encoding every `tx` frame of every capture is the corpus test's job
 * (the author's analysis tools); this file pins what each field *means*.
 */

import { describe, expect, it } from "vitest";
import { formatHex, parseHex } from "../hex.ts";
import { decodeReport } from "./frame.ts";
import { LAYOUTS, decodeRequest, encodeFrame, encodeRequest, requestKindOf, toReport, type Request, type RequestKind } from "./commands.ts";

const ascii = (text: string): string => formatHex(new TextEncoder().encode(text));

/** kind → [frame as captured, capture, line, the fields it decodes to]. Byte fields are given as hex. */
const GOLDEN: Record<RequestKind, readonly [string, string, number, Record<string, number | string>]> = {
  poll: ["10 02 00 01 01 40 10 03 41", "2026-09-28_01_idle_polling_10s", 9, {}],
  connect: ["10 02 00 01 01 10 10 03 11", "2026-09-28_03_connect_handshake", 9, {}],
  identify: ["10 02 00 01 01 13 10 03 12", "2026-09-28_03_connect_handshake", 11, {}],
  lockState: ["10 02 00 01 01 2c 10 03 2d", "2026-09-28_03_connect_handshake", 13, {}],
  storeFlags: ["10 02 00 01 01 22 10 03 23", "2026-09-28_03_connect_handshake", 15, {}],
  currentPreset: ["10 02 00 01 01 14 10 03 15", "2026-09-28_03_connect_handshake", 17, {}],
  presetName: ["10 02 00 01 02 29 00 10 03 2b", "2026-09-28_03_connect_handshake", 19, { slot: 0 }],
  imageBlock: ["10 02 00 01 02 27 00 10 03 25", "2026-09-28_03_connect_handshake", 59, { block: 0 }],
  endConnect: ["10 02 00 01 01 12 10 03 13", "2026-09-28_03_connect_handshake", 97, {}],
  disconnect: ["10 02 00 01 01 11 10 03 10", "2026-09-28_02_online_button_click", 110, {}],
  // Out3 gain 281 = +0.1 dB
  gain: ["10 02 00 01 04 34 04 19 01 10 03 2c", "2026-09-28_18_out3_gain_0_to_plus0_1", 112, { channel: 4, raw: 281 }],
  mute: ["10 02 00 01 03 35 02 01 10 03 35", "2026-09-28_22_out1_mute_off_to_on", 106, { channel: 2, on: 1 }],
  polarity: ["10 02 00 01 03 36 02 01 10 03 36", "2026-09-28_23_out1_polarity_normal_to_invert", 108, { channel: 2, inverted: 1 }],
  // Out3 delay at its maximum, 65280 samples = 680 ms
  delay: ["10 02 00 01 04 38 04 00 ff 10 03 c7", "2026-09-28_72_out3_delay_0_to_max_home", 110, { channel: 4, raw: 65280 }],
  routing: ["10 02 00 01 03 3a 02 03 10 03 38", "2026-09-28_46_matrix_out1_inb_off_to_on", 106, { channel: 2, sources: 3 }],
  crosspoint: ["10 02 00 01 05 41 04 00 17 01 10 03 56", "2026-09-28_47_matrix_out3_ina_level_0_down1", 106, { channel: 4, input: 0, raw: 279 }],
  // Out1 HPF at index 1 (20.1Hz), type 05 = the slope list's fifth item, `LK -12`
  highPass: ["10 02 00 01 05 32 02 01 00 05 10 03 31", "2026-09-29_27_out1_hpf_bypass_click_repeat2", 112, { channel: 2, index: 1, type: 5 }],
  lowPass: ["10 02 00 01 05 31 02 2b 01 14 10 03 08", "2026-09-29_31_out1_lpf_bypass_click_to_active", 106, { channel: 2, index: 299, type: 20 }],
  // Out1 band 1: +0.1 dB, index 31, Q index 35 (3.00), Peak, active
  peqBand: [
    "10 02 00 01 0a 33 02 00 79 00 1f 00 23 00 00 10 03 7e", "2026-10-01_143_out1_peq1_gain_0_to_plus0_1", 106,
    { channel: 2, band: 0, gain: 121, index: 31, q: 35, type: 0, bypassed: 0 },
  ],
  eqBypass: ["10 02 00 01 03 3c 02 01 10 03 3c", "2026-10-01_187_out1_eq_bypass_off_to_on", 106, { channel: 2, bypassed: 1 }],
  geqBand: ["10 02 00 01 05 48 00 00 79 00 10 03 34", "2026-10-01_201_geq_20hz_gain_0_up_one_step", 106, { channel: 0, band: 0, gain: 121 }],
  geqBypass: ["10 02 00 01 03 49 01 01 10 03 4a", "2026-10-01_208_geq_eq_bypass_off_to_on", 106, { channel: 1, bypassed: 1 }],
  channelName: ["10 02 00 01 0a 3d 02 53 75 62 20 31 2d 61 62 10 03 4e", "2026-10-01_219_channel_name_set", 108, { channel: 2, name: ascii("Sub 1-ab") }],
  // InA gate: attack 1 ms, release 100 ms, hold 100 ms, threshold -89.5 dB
  gate: [
    "10 02 00 01 0a 3e 00 00 00 63 00 63 00 01 00 10 03 35", "2026-10-01_60_ina_gate_threshold_-90_up1", 106,
    { channel: 0, attack: 0, release: 99, hold: 99, threshold: 1 },
  ],
  // Out1 compressor: 1:1.0, 50 ms, 500 ms, knee 0, threshold +19.5 dB
  compressor: [
    "10 02 00 01 0c 30 02 00 00 31 00 f3 01 00 00 db 00 10 03 26", "2026-10-01_21_out1_comp_threshold_plus20_down1", 106,
    { channel: 2, ratio: 0, attack: 49, release: 499, knee: 0, threshold: 219 },
  ],
  limiter: [
    "10 02 00 01 0a 3f 04 31 00 f3 01 00 00 db 00 10 03 29", "2026-09-29_152_out3_limit_threshold_plus20_down1", 107,
    { channel: 4, attack: 49, release: 499, unknown58: 0, threshold: 219 },
  ],
  linkMask: ["10 02 00 01 03 3b 00 03 10 03 3b", "2026-10-01_101_link_dialog_set_ina_inb", 110, { channel: 0, mask: 3 }],
  copy: ["10 02 00 01 03 2a 00 01 10 03 28", "2026-10-01_112_copy_in_ina_to_inb", 106, { source: 0, destination: 1 }],
  delayUnit: ["10 02 00 01 02 15 00 10 03 17", "2026-09-28_69_delay_unit_m_to_ms", 106, { unit: 0 }],
  testTone: ["10 02 00 01 03 39 01 00 10 03 3b", "2026-10-01_240_test_tone_analog_to_pink_noise", 106, { mode: 1, frequency: 0 }],
  recall: ["10 02 00 01 02 20 00 10 03 22", "2026-09-28_07_recall_f00_ok", 106, { slot: 0 }],
  storeName: [
    "10 02 00 01 0f 26 53 54 4f 52 45 20 54 45 53 54 20 20 20 20 10 03 40", "2026-09-29_64_store_u20_ok", 106,
    { name: ascii("STORE TEST    ") },
  ],
  store: ["10 02 00 01 02 21 14 10 03 37", "2026-09-29_64_store_u20_ok", 108, { slot: 20 }],
  recordRead: ["10 02 00 01 04 19 00 00 12 10 03 0f", "2026-10-01_295_file_upload_menu_open", 106, { selector: "00 00 12" }],
  slotSelect: ["10 02 00 01 02 24 13 10 03 35", "2026-10-01_295_file_upload_menu_open", 108, { slot: 19 }],
  slotBlock: ["10 02 00 01 02 28 00 10 03 2a", "2026-10-01_295_file_upload_menu_open", 110, { block: 0 }],
  downloadStart: ["10 02 00 01 01 23 10 03 22", "2026-10-01_298_file_download_unt_unchanged", 120, {}],
  recordWrite: [
    "10 02 00 01 15 1a 01 00 11 00 19 30 30 30 30 00 00 27 0f 00 01 31 32 33 34 01 10 03 2a",
    "2026-10-01_298_file_download_unt_unchanged", 122,
    { record: "01 00 11 00 19 30 30 30 30 00 00 27 0f 00 01 31 32 33 34 01" },
  ],
  // Block 0 of U19 (slot byte 0x12 counts from 0): header ff ff, "Default Preset", "InA", the gate
  slotWrite: [
    "10 02 00 01 35 25 00 12 ff ff 44 65 66 61 75 6c 74 20 50 72 65 73 65 74 49 6e 41 00 00 00 00 00 00 00 63 " +
      "00 63 00 00 00 78 00 78 00 78 00 78 00 78 00 78 00 78 00 78 00 78 00 10 03 52",
    "2026-10-01_298_file_download_unt_unchanged", 124,
    {
      block: 0, slot: 18,
      bytes: "ff ff 44 65 66 61 75 6c 74 20 50 72 65 73 65 74 49 6e 41 00 00 00 00 00 00 00 63 00 63 00 00 00 78 00 " +
        "78 00 78 00 78 00 78 00 78 00 78 00 78 00 78 00",
    },
  ],
  reboot: ["10 02 00 01 01 04 10 03 05", "2026-10-01_298_file_download_unt_unchanged", 200, {}],
  lock: ["10 02 00 01 05 2f 31 32 33 34 10 03 2e", "2026-10-01_325_lock_ok_1234", 108, { password: ascii("1234") }],
  unlock: ["10 02 00 01 06 2d 00 31 32 33 34 10 03 2f", "2026-10-01_312_unlock_ok_1234_captured", 24, { selector: 0, password: ascii("1234") }],
  ptsSetup: ["10 02 00 01 08 2e 30 30 30 30 27 0e 00 10 03 0f", "2026-10-02_125_pts_setup_ok_time_9998_off", 108, { password: ascii("0000"), time: 9998, enabled: 0 }],
};

function decoded(hex: string): Request {
  const frame = decodeReport(toReport(parseHex(hex)));
  if (!frame.ok) throw new Error(frame.error.message);
  const request = decodeRequest(frame.value);
  if (!request.ok) throw new Error(request.error.message);
  return request.value;
}

function fields(request: Request): Record<string, number | string> {
  const out: Record<string, number | string> = {};
  for (const [key, value] of Object.entries(request)) {
    if (key === "kind") continue;
    out[key] = value instanceof Uint8Array ? formatHex(value) : (value as number);
  }
  return out;
}

describe("every DSP 206 request kind, against the capture line it came from", () => {
  for (const [kind, [hex, capture, line, expected]] of Object.entries(GOLDEN)) {
    it(`${kind} — ${capture}.log, line ${line}`, () => {
      const request = decoded(hex);
      expect(request.kind).toBe(kind);
      expect(fields(request)).toEqual(expected);
      expect(formatHex(encodeRequest(request))).toBe(hex);
    });
  }

  it("covers every request kind of the table — the 43 commands the corpus holds", () => {
    expect(Object.keys(GOLDEN).sort()).toEqual(Object.keys(LAYOUTS).sort());
    expect(Object.keys(LAYOUTS).length).toBe(43);
  });
});

describe("a preset name is sent in the tool PC's ANSI code page", () => {
  it("Test ÄÖÜäöüß€ = 54 65 73 74 20 c4 d6 dc e4 f6 fc df 80 20, padded with one space — 2026-10-01_379, line 109", () => {
    const hex = "10 02 00 01 0f 26 54 65 73 74 20 c4 d6 dc e4 f6 fc df 80 20 10 03 60";
    const request = decoded(hex);
    expect(request.kind === "storeName" && formatHex(request.name)).toBe("54 65 73 74 20 c4 d6 dc e4 f6 fc df 80 20");
    expect(formatHex(encodeRequest(request))).toBe(hex);
  });
});

describe("a lock carries the password it sets (2026-10-02, forty-fourth slice)", () => {
  it("2f 5678 — 2026-10-02_14_lock_ok_5678.log, line 108", () => {
    const hex = "10 02 00 01 05 2f 35 36 37 38 10 03 26";
    const request = decoded(hex);
    expect(request.kind === "lock" && formatHex(request.password)).toBe(ascii("5678"));
    expect(formatHex(encodeRequest(request))).toBe(hex);
  });

  it("the unlock with it, 2d 00 5678 — 2026-10-02_20_unlock_ok_5678.log, line 28", () => {
    const hex = "10 02 00 01 06 2d 00 35 36 37 38 10 03 27";
    const request = decoded(hex);
    expect(request.kind === "unlock" && formatHex(request.password)).toBe(ascii("5678"));
    expect(formatHex(encodeRequest(request))).toBe(hex);
  });
});

describe("the PTS: setup and unlock (2026-10-02, forty-ninth slice)", () => {
  it("2e switches PTS on, Time 9999 — 2026-10-02_139_pts_setup_ok_time_9999_on.log, line 108", () => {
    const hex = "10 02 00 01 08 2e 30 30 30 30 27 0f 01 10 03 0f";
    const request = decoded(hex);
    expect(request.kind === "ptsSetup" && [formatHex(request.password), request.time, request.enabled]).toEqual([ascii("0000"), 9999, 1]);
    expect(formatHex(encodeRequest(request))).toBe(hex);
  });

  it("2e sets Time 2, big-endian 00 02 — 2026-10-02_153_pts_setup_ok_time_2_on.log, line 108", () => {
    const hex = "10 02 00 01 08 2e 30 30 30 30 00 02 01 10 03 25";
    const request = decoded(hex);
    expect(request.kind === "ptsSetup" && [request.time, request.enabled]).toEqual([2, 1]);
    expect(formatHex(encodeRequest(request))).toBe(hex);
  });

  it("2e switches PTS off, Time 9999 — 2026-10-02_167_pts_setup_ok_time_9999_off_restore.log, line 108", () => {
    const hex = "10 02 00 01 08 2e 30 30 30 30 27 0f 00 10 03 0e";
    const request = decoded(hex);
    expect(request.kind === "ptsSetup" && [request.time, request.enabled]).toEqual([9999, 0]);
    expect(formatHex(encodeRequest(request))).toBe(hex);
  });

  it("the PTS unlock, 2d 01 0000 — 2026-10-02_156_pts_password_ok_0000.log, line 26", () => {
    const hex = "10 02 00 01 06 2d 01 30 30 30 30 10 03 2a";
    const request = decoded(hex);
    expect(request.kind === "unlock" && [request.selector, formatHex(request.password)]).toEqual([1, ascii("0000")]);
    expect(formatHex(encodeRequest(request))).toBe(hex);
  });

  it("an untouched password field goes out as typed, `****` — 2026-10-02_145_unlock_1234_after_power_cycle_pts_on.log, line 28", () => {
    const request = decoded("10 02 00 01 06 2d 00 2a 2a 2a 2a 10 03 2b");
    expect(request.kind === "unlock" && [request.selector, formatHex(request.password)]).toEqual([0, ascii("****")]);
  });
});

describe("a request is addressed to the device ID (2026-10-01_399, _400: tool and unit at ID 2)", () => {
  it("the idle poll to ID 2 — 2026-10-01_399, line 100", () => {
    expect(formatHex(encodeRequest({ kind: "poll" }, 2))).toBe("10 02 00 02 01 40 10 03 42");
  });

  it("the disconnect to ID 2 — 2026-10-01_400, line 107", () => {
    expect(formatHex(encodeRequest({ kind: "disconnect" }, 2))).toBe("10 02 00 02 01 11 10 03 13");
  });

  it("a device ID outside the manual's 1…254 is refused", () => {
    expect(() => encodeRequest({ kind: "poll" }, 0)).toThrow(/outside 1…254/);
    expect(() => encodeRequest({ kind: "poll" }, 255)).toThrow(/outside 1…254/);
  });
});

describe("the request table refuses what the tool never sends", () => {
  // Invented frames, built with a correct checksum so that only the request layer can refuse them.
  const refuse = (command: number, data: string) => {
    const frame = decodeReport(toReport(encodeFrame(command, parseHex(data))));
    if (!frame.ok) throw new Error(frame.error.message);
    return decodeRequest(frame.value);
  };

  it("a command no capture has shown", () => {
    expect(requestKindOf(0x42)).toBeUndefined();
    const result = refuse(0x42, "");
    expect(result.ok ? undefined : result.error.code).toBe("unknown-command");
  });

  it("a gain above the tool's +12.0dB stop (raw 401)", () => {
    const result = refuse(0x34, "02 91 01");
    expect(result.ok ? undefined : result.error.code).toBe("field-out-of-range");
  });

  it("a ninth PEQ band on an input — inputs have eight", () => {
    const result = refuse(0x33, "00 08 78 00 1f 00 23 00 00");
    expect(result.ok ? undefined : result.error.code).toBe("field-out-of-range");
  });

  it("an unlock selector beyond 01 — only the unit lock and the PTS are known", () => {
    const result = refuse(0x2d, "02 30 30 30 30");
    expect(result.ok ? undefined : result.error.code).toBe("field-out-of-range");
  });

  it("a copy across sides", () => {
    expect(() => encodeRequest({ kind: "copy", source: 0, destination: 2 })).toThrow(/one side/);
  });

  it("a frame whose data length does not fit its command", () => {
    const result = refuse(0x34, "02 19");
    expect(result.ok ? undefined : result.error.code).toBe("data-length");
  });

  it("encodes a value the tool cannot reach as an error, not a clamp", () => {
    expect(() => encodeRequest({ kind: "delay", channel: 2, raw: 65281 })).toThrow(/outside 0…65280/);
  });
});
