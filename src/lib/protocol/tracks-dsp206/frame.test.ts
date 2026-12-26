/**
 * Golden tests for the DSP 206 framing. Every fixture is a whole 64-byte report from a real capture,
 * cited by file and line. Replaying whole captures is the job of
 * the author's analysis tools.
 */

import { describe, expect, it } from "vitest";
import { formatHex, parseHex } from "../hex.ts";
import { checksumOf, decodeReport, REPORT_LENGTH, StreamFramer } from "./frame.ts";
import { BLOCK_STRIDE, imageBlockOf } from "./image.ts";

// captures/2026-09-28_01_idle_polling_10s.log, line 9 — the idle poll.
const POLL =
  "10 02 00 01 01 40 10 03 41 40 00 a8 43 a4 07 d7 43 a4 07 08 93 38 05 e3 3c 40 00 a8 43 a4 07 " +
  "e3 3c 40 00 a8 43 a4 07 c0 fd 18 0d 0d 3b 40 00 a8 43 a4 07 d7 43 a4 07 08 93 38 05 d8 fd 18 0d d8";
// same file, line 10 — its answer.
const POLL_ANSWER =
  "10 02 01 00 27 40 81 37 e8 ad 36 34 00 00 00 00 00 00 81 37 e7 ad 36 7e 82 37 95 ad 36 7e 82 37 " +
  "95 ad 36 7e 00 00 00 00 00 00 00 00 10 03 22 00 00 00 00 20 00 00 00 00 00 10 03 7f 00 54 a9 28";
// 2026-09-28_03_connect_handshake.log, line 51 — preset name request k = 0x10: a data byte 10, unstuffed.
const NAME_REQUEST_10 =
  "10 02 00 01 02 29 10 10 03 3b 00 30 ac a8 07 48 ac a8 07 08 93 38 05 e3 3c 40 00 30 ac a8 07 " +
  "e3 3c 40 00 30 ac a8 07 c0 fd 97 01 0d 3b 40 00 30 ac a8 07 48 ac a8 07 08 93 38 05 d8 fd 97 01 d8";
// same file, line 12 — the identification answer.
const IDENT_ANSWER =
  "10 02 01 00 0e 13 44 53 50 32 30 36 20 56 30 31 30 34 50 10 03 4d 36 7f 32 37 83 a7 36 7f 32 37 " +
  "83 a7 36 7f 00 00 00 00 00 00 00 00 10 03 99 00 00 00 00 20 00 00 00 00 00 10 03 7f 00 54 a9 28";
// same file, line 60 — state image block 0.
const IMAGE_BLOCK_0 =
  "10 02 01 00 34 24 00 ff 00 44 65 66 61 75 6c 74 20 50 72 65 73 65 74 49 6e 41 00 00 00 00 00 00 " +
  "00 63 00 63 00 00 00 78 00 78 00 78 00 78 00 78 00 78 00 78 00 78 00 78 00 10 03 bf 00 54 a9 28";

// captures/2026-10-01_399_connect_dialog_scanning_after_id_2.log, line 10 —
// the connect request with the tool and the unit at device ID 2.
const CONNECT_TO_ID_2 =
  "10 02 00 02 01 10 10 03 12 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 " +
  "00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00";
// same file, line 11 — its answer.
const CONNECT_ANSWER_FROM_ID_2 =
  "10 02 02 00 02 10 19 10 03 08 37 6b 00 00 00 00 00 00 a7 36 7b a9 37 8d a7 36 7b a8 37 6a a7 36 " +
  "7b a9 37 8d 00 00 00 00 00 00 00 00 10 03 61 00 00 00 00 20 00 00 00 00 00 10 03 7f 00 5c a9 a0";
// same file, line 100 — the idle poll to ID 2.
const POLL_TO_ID_2 =
  "10 02 00 02 01 40 10 03 42 40 00 f8 1f f6 14 01 20 f6 14 88 97 fb 07 e3 3c 40 00 f8 1f f6 14 e3 " +
  "3c 40 00 f8 1f f6 14 c0 fd 36 14 0d 3b 40 00 f8 1f f6 14 01 20 f6 14 88 97 fb 07 d8 fd 36 14 d8";
// 2026-10-01_400_disconnect_device_id_2_before_way_back.log, line 107 — the disconnect to ID 2.
const DISCONNECT_TO_ID_2 =
  "10 02 00 02 01 11 10 03 13 40 00 f8 1f f6 14 27 20 f6 14 88 97 fb 07 e3 3c 40 00 f8 1f f6 14 e3 " +
  "3c 40 00 f8 1f f6 14 c0 fd 36 14 0d 3b 40 00 f8 1f f6 14 27 20 f6 14 88 97 fb 07 d8 fd 36 14 d8";
// 2026-10-01_401_connect_tool_id_2_device_id_1.log, line 11 — a unit at ID 1 answering a request to ID 2.
const ANSWER_FROM_ID_1_TO_REQUEST_FOR_2 =
  "10 02 01 00 02 10 19 10 03 0b 37 b6 00 00 00 00 00 00 a9 36 e0 49 37 b6 a9 36 e0 49 37 b6 a9 36 " +
  "e0 48 37 7f 00 00 00 00 00 00 00 00 10 03 ad 00 00 00 00 20 00 00 00 00 00 10 03 7c 00 5c a9 a0";

function decoded(text: string) {
  const result = decodeReport(parseHex(text));
  if (!result.ok) throw new Error(result.error.message);
  return result.value;
}

describe("the DSP 206 frame", () => {
  it("decodes the idle poll", () => {
    const frame = decoded(POLL);
    expect([frame.source, frame.destination, frame.command]).toEqual([0x00, 0x01, 0x40]);
    expect(frame.data).toHaveLength(0);
    expect(formatHex(frame.bytes)).toBe("10 02 00 01 01 40 10 03 41");
    expect(frame.padding).toHaveLength(REPORT_LENGTH - 9);
  });

  it("cuts the poll answer by its length byte 0x27", () => {
    const frame = decoded(POLL_ANSWER);
    expect([frame.source, frame.destination, frame.command]).toEqual([0x01, 0x00, 0x40]);
    expect(frame.data).toHaveLength(38);
    expect(frame.checksum).toBe(0x22);
  });

  it("does not unstuff a data byte 10 — the length byte decides where the frame ends", () => {
    const frame = decoded(NAME_REQUEST_10);
    expect(frame.command).toBe(0x29);
    expect(formatHex(frame.data)).toBe("10");
    expect(formatHex(frame.bytes)).toBe("10 02 00 01 02 29 10 10 03 3b");
  });

  it("carries the model identification as ASCII", () => {
    const frame = decoded(IDENT_ANSWER);
    expect(frame.command).toBe(0x13);
    expect(new TextDecoder().decode(frame.data)).toBe("DSP206 V0104P");
  });

  it("recomputes the checksum as the XOR of every byte before it", () => {
    for (const text of [POLL, POLL_ANSWER, NAME_REQUEST_10, IDENT_ANSWER, IMAGE_BLOCK_0]) {
      const frame = decoded(text);
      expect(checksumOf(frame.bytes.subarray(0, -1))).toBe(frame.checksum);
    }
  });

  it("refuses a flipped checksum, a wrong start, a length past the report and a short report", () => {
    const bad = parseHex(POLL);
    bad[8] = 0x42;
    expect(decodeReport(bad)).toMatchObject({ ok: false, error: { code: "checksum-mismatch" } });
    const noStart = parseHex(POLL);
    noStart[1] = 0x03;
    expect(decodeReport(noStart)).toMatchObject({ ok: false, error: { code: "frame-start-missing" } });
    const long = parseHex(POLL);
    long[4] = 0x60;
    expect(decodeReport(long)).toMatchObject({ ok: false, error: { code: "frame-length-overrun" } });
    const wrongLength = parseHex(POLL);
    wrongLength[4] = 0x02;
    expect(decodeReport(wrongLength)).toMatchObject({ ok: false, error: { code: "frame-end-missing" } });
    expect(decodeReport(parseHex(POLL).subarray(0, 63))).toMatchObject({ ok: false, error: { code: "report-size" } });
  });
});

describe("the address bytes: offset 2 the sender, offset 3 the addressee (2026-10-01_399, device ID 2)", () => {
  it("a request goes from the PC (00) to the device ID", () => {
    for (const text of [CONNECT_TO_ID_2, POLL_TO_ID_2, DISCONNECT_TO_ID_2]) {
      expect([decoded(text).source, decoded(text).destination]).toEqual([0x00, 0x02]);
    }
  });

  it("an answer comes from the device ID to the PC (00)", () => {
    const frame = decoded(CONNECT_ANSWER_FROM_ID_2);
    expect([frame.source, frame.destination, frame.command, formatHex(frame.data)]).toEqual([0x02, 0x00, 0x10, "19"]);
  });

  it("the device answers from its own ID, whatever ID the request named — 2026-10-01_401", () => {
    expect(decoded(ANSWER_FROM_ID_1_TO_REQUEST_FOR_2).source).toBe(0x01);
  });

  it("the checksum covers the address bytes: the same command differs in both by the ID's XOR", () => {
    const toTwo = decoded(POLL_TO_ID_2);
    const toOne = decoded(POLL);
    expect(toTwo.checksum ^ toOne.checksum).toBe(0x02 ^ 0x01);
    for (const text of [CONNECT_TO_ID_2, CONNECT_ANSWER_FROM_ID_2, POLL_TO_ID_2, DISCONNECT_TO_ID_2]) {
      const frame = decoded(text);
      expect(checksumOf(frame.bytes.subarray(0, -1))).toBe(frame.checksum);
    }
  });
});

describe("the state image block", () => {
  it("places block 0's 50 bytes at offset 0", () => {
    const block = imageBlockOf(decoded(IMAGE_BLOCK_0));
    expect(block?.index).toBe(0);
    expect(block?.offset).toBe(0);
    expect(block?.bytes).toHaveLength(BLOCK_STRIDE);
    expect(new TextDecoder().decode(block?.bytes.subarray(2, 16))).toBe("Default Preset");
  });

  it("ignores every other command", () => {
    expect(imageBlockOf(decoded(POLL_ANSWER))).toBeUndefined();
  });
});

describe("the LAN byte stream (TCP 9761): the same frames, bare and back to back — 2026-10-01_530", () => {
  // Lines 13, 14 and 16 of 2026-10-01_530_lan_connect_dialog_open.log, copied.
  const identify = parseHex("10 02 00 01 01 10 10 03 11");
  const identified = parseHex("10 02 01 00 02 10 19 10 03 0b");
  const model = parseHex("10 02 01 00 0e 13 44 53 50 32 30 36 20 56 30 31 30 34 50 10 03 4d");

  it("cuts one frame per read, with no report around it", () => {
    const items = new StreamFramer().push(identified);
    expect(items.map((item) => (item.kind === "frame" ? `${item.frame.command.toString(16)} ${formatHex(item.frame.data)}` : item.error.code))).toEqual(["10 19"]);
  });

  it("holds a frame split over reads until its last byte — a read is not a frame boundary", () => {
    const framer = new StreamFramer();
    expect(framer.push(model.subarray(0, 7))).toEqual([]);
    expect(framer.pending).toBe(7);
    const items = framer.push(model.subarray(7));
    expect(items).toHaveLength(1);
    expect(items[0]?.kind === "frame" && new TextDecoder().decode(items[0].frame.data)).toBe("DSP206 V0104P");
    expect(framer.pending).toBe(0);
  });

  it("cuts two frames out of one read and keys them by the length byte, not by a 10 03 search", () => {
    const both = new Uint8Array([...identify, ...identified]);
    const items = new StreamFramer().push(both);
    expect(items.map((item) => (item.kind === "frame" ? formatHex(item.frame.bytes) : item.error.code))).toEqual([formatHex(identify), formatHex(identified)]);
  });

  it("reports stray bytes and a bad checksum, then resynchronises on the next 10 02", () => {
    const broken = new Uint8Array(identified);
    broken[broken.length - 1] = 0x00;
    const items = new StreamFramer().push(new Uint8Array([0xaa, 0xbb, ...broken, ...identify]));
    expect(items.map((item) => (item.kind === "frame" ? formatHex(item.frame.bytes) : item.error.code))).toEqual([
      "stray-bytes", "checksum-mismatch", "stray-bytes", formatHex(identify),
    ]);
  });
});
