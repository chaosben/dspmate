/**
 * t.racks DSP 206 — the frame, inside a 64-byte USB HID report or in a byte stream (LAN).
 *
 * Source: protocol/frames.md, "Framing" `[verified]` — 351 frames over
 * captures 2026-09-28_01…_03, 12 distinct commands, every one matching the checksum.
 *
 *   10 02 <src> <dst> <n> <cmd> <data: n-1 bytes> 10 03 <xor> <padding up to 64 bytes>
 *
 * The PC is address `00`, the device is its device ID (`ID Number Select`, 1 by default): a request
 * is `10 02 00 <id>`, an answer `10 02 <id> 00` (2026-10-01_399, with ID 2).
 *
 * The frame is **length-framed**: `10 03` is checked at the offset the length byte gives, never
 * searched for. A data byte `10` is sent unstuffed (`10 02 00 01 02 29 10 10 03 3b`,
 * 2026-09-28_03 line 51), so a scan for `10 03` would cut that frame one byte early.
 *
 * Over LAN (TCP 9761) the same frames travel bare, back to back in a byte stream, without a report
 * around them (2026-10-01_530): `StreamFramer` cuts them by the same length byte, across reads.
 *
 * What this module deliberately does not know: what any command means, or what any data byte is.
 * Those are `probable` at best today and belong to a later layer (plan of 2026-09-28).
 */

import { fail, ok, type ProtocolError, type Result } from "../result.ts";
import { formatHex } from "../hex.ts";

export const REPORT_LENGTH = 64;
export const DLE = 0x10;
export const STX = 0x02;
export const ETX = 0x03;

/** Absolute offsets inside the report, as documented in frames.md. */
export const OFFSET = { start: 0, source: 2, destination: 3, length: 4, command: 5, data: 6 } as const;

export interface Frame {
  /** The frame, `10 02` through the checksum byte — a view into the report. */
  readonly bytes: Uint8Array;
  /** Offset 2 — the sender: `00` for the PC, the device ID for the device. */
  readonly source: number;
  /** Offset 3 — the addressee: the device ID in a request, `00` in an answer. */
  readonly destination: number;
  readonly command: number;
  /** The `n - 1` bytes after the command — a view into the report. */
  readonly data: Uint8Array;
  readonly checksum: number;
  /** Report bytes after the frame. Content `unknown`; carried, never interpreted. */
  readonly padding: Uint8Array;
}

/** XOR of every byte before the checksum, `10 02` and the address bytes included. */
export function checksumOf(frameWithoutChecksum: Uint8Array): number {
  let value = 0;
  for (const byte of frameWithoutChecksum) value ^= byte;
  return value;
}

/** Decode one HID report. The bytes are not copied. */
export function decodeReport(report: Uint8Array): Result<Frame> {
  if (report.length !== REPORT_LENGTH) {
    return fail("report-size", `a HID report is ${REPORT_LENGTH} bytes, got ${report.length}`, report);
  }
  return decodeAt(report);
}

/** Decode a frame that starts at offset 0 of `report`; what follows it is padding. */
function decodeAt(report: Uint8Array): Result<Frame> {
  if (report[0] !== DLE || report[1] !== STX) {
    return fail("frame-start-missing", `report does not begin with 10 02: ${formatHex(report.subarray(0, 8))}`, report);
  }
  const n = report[OFFSET.length] ?? 0;
  const end = OFFSET.command + n; // offset of the closing 10
  if (n === 0 || end + 3 > report.length) {
    return fail("frame-length-overrun", `length byte ${n} does not fit ${report.length} bytes`, report);
  }
  if (report[end] !== DLE || report[end + 1] !== ETX) {
    return fail(
      "frame-end-missing",
      `no 10 03 at offset ${end} where length ${n} puts it: ${formatHex(report.subarray(0, end + 3))}`,
      report,
    );
  }
  const checksum = report[end + 2] ?? 0;
  const expected = checksumOf(report.subarray(0, end + 2));
  if (checksum !== expected) {
    return fail(
      "checksum-mismatch",
      `checksum ${checksum.toString(16).padStart(2, "0")}, XOR gives ${expected.toString(16).padStart(2, "0")}: ` +
        formatHex(report.subarray(0, end + 3)),
      report,
    );
  }
  return ok({
    bytes: report.subarray(0, end + 3),
    source: report[OFFSET.source] ?? 0,
    destination: report[OFFSET.destination] ?? 0,
    command: report[OFFSET.command] ?? 0,
    data: report.subarray(OFFSET.data, end),
    checksum,
    padding: report.subarray(end + 3),
  });
}

/** The length of a frame from its first five bytes: `10 02 <src> <dst> <n>` + n + `10 03 <xor>`. */
const frameLength = (n: number): number => OFFSET.command + n + 3;

export type StreamItem =
  | { readonly kind: "frame"; readonly frame: Frame }
  | { readonly kind: "error"; readonly error: ProtocolError };

/**
 * Cuts frames out of one direction of a byte stream. `push` takes the bytes of one read and returns
 * every frame completed by them; a frame split over reads is held until its last byte arrives (a read
 * is never a frame boundary). Bytes that start no frame are skipped up to the next `10 02` and
 * reported as `stray-bytes`; a frame that fails its end or checksum is reported and skipped by its
 * first byte, so the next `10 02` is tried. Nothing is copied but the held tail.
 */
export class StreamFramer {
  private held = new Uint8Array(0);

  push(bytes: Uint8Array): StreamItem[] {
    const buffer = new Uint8Array(this.held.length + bytes.length);
    buffer.set(this.held);
    buffer.set(bytes, this.held.length);
    const out: StreamItem[] = [];
    let at = 0;
    while (at < buffer.length) {
      if (buffer[at] !== DLE || (at + 1 < buffer.length && buffer[at + 1] !== STX)) {
        let next = at + 1;
        while (next < buffer.length && !(buffer[next] === DLE && (next + 1 >= buffer.length || buffer[next + 1] === STX))) next += 1;
        const stray = buffer.subarray(at, next);
        out.push({ kind: "error", error: { code: "stray-bytes", message: `${stray.length} byte(s) before 10 02: ${formatHex(stray.subarray(0, 16))}`, bytes: stray } });
        at = next;
        continue;
      }
      if (at + OFFSET.length >= buffer.length) break; // the length byte has not arrived yet
      const length = frameLength(buffer[at + OFFSET.length] ?? 0);
      if (at + length > buffer.length) break; // the frame's tail has not arrived yet
      const decoded = decodeAt(buffer.subarray(at, at + length));
      if (decoded.ok) {
        out.push({ kind: "frame", frame: decoded.value });
        at += length;
      } else {
        out.push({ kind: "error", error: decoded.error });
        at += 1;
      }
    }
    this.held = buffer.slice(at);
    return out;
  }

  /** Bytes held for an unfinished frame. */
  get pending(): number {
    return this.held.length;
  }
}
