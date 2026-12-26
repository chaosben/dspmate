/**
 * PHONIC i2600 — the 13-byte frame.
 *
 * Source: protocol/frames.md, "Common frame layout" `[verified]` — 5300 frames
 * across nine captures; two of them are independent recordings of the same connect and are
 * byte-for-byte identical.
 *
 * The whole reason this module exists as its own layer: **the frame is length-framed, not
 * delimiter-framed.** `f0`/`f7` are a validity check, and cutting at the next `f7` is wrong twice
 * over —
 *
 *   - 35 frames across the captures carry `f0` or `f7` *inside* the payload, two of them already in
 *     the first connect capture (`f0 12 00 17 00 f0 04 …` is a read at address `0x00f0`);
 *   - one frame arrived across two reads, so a frame need not be delivered in one piece.
 *
 * There is no checksum and no length field; the length is fixed.
 */

import { fail, ok, type ProtocolError, type Result } from "../result.ts";
import { formatHex } from "../hex.ts";

export const FRAME_LENGTH = 13;
export const FRAME_START = 0xf0;
export const FRAME_END = 0xf7;

/**
 * Byte 1 — "who wrote this frame", not a device id to match a profile against. Requests always carry
 * `0x12`; a response carries `0x12` when it *is* the request frame with bytes overwritten (`0x00`
 * hello, `0x09` mute, `0x17` read). The one frame the device builds itself, the `0x13` answer, has no
 * sender: bytes 1 and 2 carry the acting and clipping flags there (transaction.ts), `0x00` at rest.
 */
export const SENDER_TOOL = 0x12;
export const SENDER_DEVICE = 0x00;

/** Absolute offsets inside the frame, as documented in frames.md. */
export const OFFSET = { start: 0, sender: 1, unknown: 2, command: 3, payload: 4, end: 12 } as const;
export const PAYLOAD_LENGTH = OFFSET.end - OFFSET.payload;

export interface Frame {
  /** All 13 bytes, `f0` … `f7`. */
  readonly bytes: Uint8Array;
  /** Byte 1 — see SENDER_TOOL / SENDER_DEVICE. */
  readonly sender: number;
  /** Byte 2 — `0x00` in every request and write echo; the clipping flags in a `0x13` answer. */
  readonly unknown: number;
  /** Byte 3 — see COMMAND in commands.ts. */
  readonly command: number;
  /** Bytes 4…11, a view into `bytes`. Command-specific; a response overwrites it in place. */
  readonly payload: Uint8Array;
}

/** Wraps exactly 13 bytes, checking the delimiters. The bytes are not copied. */
export function decodeFrame(bytes: Uint8Array): Result<Frame> {
  if (bytes.length !== FRAME_LENGTH) {
    return fail(
      "frame-too-short",
      `a frame is ${FRAME_LENGTH} bytes, got ${bytes.length}: ${formatHex(bytes)}`,
      bytes,
    );
  }
  if (bytes[OFFSET.start] !== FRAME_START || bytes[OFFSET.end] !== FRAME_END) {
    return fail(
      "frame-not-delimited",
      `the ${FRAME_LENGTH}-byte frame is not framed by f0 … f7 (${formatHex(bytes)}) — ` +
        `the byte stream is out of step`,
      bytes,
    );
  }
  return ok({
    bytes,
    sender: bytes[OFFSET.sender] ?? 0,
    unknown: bytes[OFFSET.unknown] ?? 0,
    command: bytes[OFFSET.command] ?? 0,
    payload: bytes.subarray(OFFSET.payload, OFFSET.end),
  });
}

export interface FrameReaderOutput {
  readonly frames: Frame[];
  /** One per frame that failed the delimiter check — the stream is out of step from there on. */
  readonly errors: ProtocolError[];
}

/**
 * Cuts one direction's byte stream into frames — **every 13 bytes, regardless of chunk boundaries.**
 *
 * One reader per direction: the two directions are separate streams, and mixing them would frame
 * across a request/response boundary. A chunk may hold several frames, part of one, or one byte.
 */
export class FrameReader {
  #pending: number[] = [];

  /** Bytes of an incomplete frame currently held back. */
  get pending(): number {
    return this.#pending.length;
  }

  /**
   * A copy of those bytes. Worth logging when a link goes down or a capture segment was cut
   * mid-frame: they are the only record of what was in flight.
   */
  get pendingBytes(): Uint8Array {
    return new Uint8Array(this.#pending);
  }

  /** Drops a partial frame — for resynchronizing after a link error. */
  reset(): void {
    this.#pending = [];
  }

  push(chunk: Uint8Array): FrameReaderOutput {
    const frames: Frame[] = [];
    const errors: ProtocolError[] = [];
    for (const byte of chunk) {
      this.#pending.push(byte);
      if (this.#pending.length < FRAME_LENGTH) continue;
      const result = decodeFrame(new Uint8Array(this.#pending));
      this.#pending = [];
      if (result.ok) frames.push(result.value);
      else errors.push(result.error);
    }
    return { frames, errors };
  }
}
