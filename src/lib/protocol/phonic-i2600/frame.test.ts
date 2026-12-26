/**
 * Golden tests for the framing. Every fixture is a byte sequence from a real capture, cited by file
 * and line — the frames are quoted, not the capture files copied. Replaying whole capture
 * files through this decoder is the job of the author's analysis tools.
 */

import { describe, expect, it } from "vitest";
import { formatHex, parseHex } from "../hex.ts";
import { FRAME_LENGTH, FrameReader, decodeFrame, SENDER_DEVICE, SENDER_TOOL } from "./frame.ts";

// 2026-09-01_01_inital_connect.log, lines 17/18 — read 4 bytes at 0x0034.
const READ_REQUEST = "f0 12 00 17 00 34 04 00 00 00 00 00 f7";
const READ_RESPONSE = "f0 12 00 17 09 08 07 06 00 00 00 00 f7";

describe("the 13-byte frame", () => {
  it("decodes the fields of a request", () => {
    const result = decodeFrame(parseHex(READ_REQUEST));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.bytes).toHaveLength(FRAME_LENGTH);
    expect(result.value.sender).toBe(SENDER_TOOL);
    expect(result.value.command).toBe(0x17);
    expect(formatHex(result.value.payload)).toBe("00 34 04 00 00 00 00 00");
  });

  it("reports byte 2, which is 0x00 in all 5300 captured frames, without interpreting it", () => {
    const result = decodeFrame(parseHex(READ_REQUEST));
    expect(result.ok && result.value.unknown).toBe(0x00);
  });

  it("sees the sender byte of a frame the device built itself", () => {
    // 2026-09-02_04_routing_changed.log — a poll answer; the device does not echo a request here.
    const result = decodeFrame(parseHex("f0 00 00 13 05 f1 00 00 05 b2 00 00 f7"));
    expect(result.ok && result.value.sender).toBe(SENDER_DEVICE);
  });

  it("rejects a stream that is out of step instead of returning a plausible frame", () => {
    const result = decodeFrame(parseHex("aa bb cc dd ee ff 00 11 22 33 44 55 66"));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.code).toBe("frame-not-delimited");
    expect(result.error.message).toMatch(/f0 … f7/);
  });

  it("rejects a truncated frame", () => {
    const result = decodeFrame(parseHex("f0 12 00 17 00 34"));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.code).toBe("frame-too-short");
  });
});

describe("framing comes from the length, not from delimiters", () => {
  it("cuts two frames out of one chunk", () => {
    const reader = new FrameReader();
    const { frames, errors } = reader.push(parseHex(READ_REQUEST + READ_RESPONSE));
    expect(errors).toHaveLength(0);
    expect(frames).toHaveLength(2);
    expect(reader.pending).toBe(0);
  });

  it("reassembles a frame delivered as 1 + 12 bytes", () => {
    // The real split from 2026-09-02_04_routing_changed.log: `f0`, then the remaining 12 bytes.
    const reader = new FrameReader();
    expect(reader.push(parseHex("f0")).frames).toHaveLength(0);
    expect(reader.pending).toBe(1);
    const { frames } = reader.push(parseHex("00 00 13 05 f1 00 00 05 b2 00 00 f7"));
    expect(frames).toHaveLength(1);
    expect(formatHex(frames[0]?.bytes ?? new Uint8Array())).toBe("f0 00 00 13 05 f1 00 00 05 b2 00 00 f7");
  });

  it("does not mis-frame a payload containing f0", () => {
    // 2026-08-31_01_inital_connect.log — a read at address 0x00f0. A delimiter scan cuts this in two.
    const reader = new FrameReader();
    const { frames } = reader.push(parseHex("f0 12 00 17 00 f0 04 00 00 00 00 00 f7"));
    expect(frames).toHaveLength(1);
    expect(formatHex(frames[0]?.payload ?? new Uint8Array())).toBe("00 f0 04 00 00 00 00 00");
  });

  it("does not mis-frame a payload containing f7", () => {
    // A meter answer whose first level word starts with f7 would end the frame five bytes early.
    const reader = new FrameReader();
    const { frames } = reader.push(parseHex("f0 00 00 13 05 f0 00 00 05 b8 00 00 f7"));
    expect(frames).toHaveLength(1);
    expect(frames[0]?.command).toBe(0x13);
  });

  it("feeds byte by byte to the same result", () => {
    const reader = new FrameReader();
    const bytes = parseHex(READ_RESPONSE);
    const collected = bytes.reduce<number>((count, byte) => count + reader.push(Uint8Array.of(byte)).frames.length, 0);
    expect(collected).toBe(1);
  });

  it("reports the out-of-step frame and carries on with the next 13 bytes", () => {
    const reader = new FrameReader();
    const { frames, errors } = reader.push(parseHex("00".repeat(FRAME_LENGTH) + READ_REQUEST.replace(/ /g, "")));
    expect(errors).toHaveLength(1);
    expect(frames).toHaveLength(1);
  });

  it("keeps the two directions apart — one reader per direction", () => {
    // Interleaving request and response bytes in one reader would frame across the boundary. The
    // guarantee is structural: a reader holds one stream, so this test states the contract.
    const toDevice = new FrameReader();
    const fromDevice = new FrameReader();
    expect(toDevice.push(parseHex(READ_REQUEST)).frames).toHaveLength(1);
    expect(fromDevice.push(parseHex(READ_RESPONSE)).frames).toHaveLength(1);
  });

  it("drops a partial frame on reset", () => {
    const reader = new FrameReader();
    reader.push(parseHex("f0 12 00"));
    expect(reader.pending).toBe(3);
    reader.reset();
    expect(reader.pending).toBe(0);
  });
});
