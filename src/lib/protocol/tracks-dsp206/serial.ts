/**
 * t.racks DSP 206 — the RS-232 remote-control set on the `[RS232/485PORT]`, 115200 8N1.
 *
 * Source: the tool's own `RS232 Protocal Code` dialog (rs232-code-table.md) and
 * what the unit answered on its serial port: protocol/frames.md,
 * "RS-232 remote-control set" (captures 2026-09-29_93…_97, 2026-10-01_445…_478).
 *
 *   request  7b 7d <address> <command> <d1> <d2> <d3> 7d 7b   — nine bytes, no checksum
 *   answer   bare bytes, no framing; their number depends on the command
 *
 * An answer carries nothing that names the request, so it is read against the request that was sent.
 * Volumes use the raw of the USB gain law (`scaling.ts`), here big-endian.
 */

import { fail, ok, type Result } from "../result.ts";
import { formatHex } from "../hex.ts";

export const SERIAL_COMMAND = {
  gainStep: 0x41, mute: 0x42, loadPreset: 0x43, inputVolume: 0x44, outputVolume: 0x45,
  getGain: 0x48, getMute: 0x49, getPreset: 0x4a,
} as const;

/** The two bytes every set command is answered with: ASCII `OK`. */
export const SERIAL_OK = new Uint8Array([0x4f, 0x4b]);

export type SerialSide = "in" | "out";

export type SerialRequest =
  /** One step up or down: 0.5 dB (5 raw) at 0 dB. */
  | { readonly kind: "gainStep"; readonly side: SerialSide; readonly channel: number; readonly down: boolean }
  | { readonly kind: "mute"; readonly side: SerialSide; readonly channel: number; readonly on: boolean }
  /** `slot` 0 = `F00`, 1…20 = `U01`…`U20`, numbered as the USB `14` answer. */
  | { readonly kind: "loadPreset"; readonly slot: number }
  | { readonly kind: "inputVolume"; readonly channel: number; readonly raw: number }
  | { readonly kind: "outputVolume"; readonly channel: number; readonly raw: number }
  | { readonly kind: "getGain"; readonly side: SerialSide; readonly channel: number }
  | { readonly kind: "getMute"; readonly side: SerialSide; readonly channel: number }
  | { readonly kind: "getPreset" };

export type SerialAnswer =
  | { readonly kind: "ok" }
  | { readonly kind: "gain"; readonly raw: number }
  | { readonly kind: "mute"; readonly side: SerialSide; readonly channel: number; readonly on: boolean }
  | { readonly kind: "preset"; readonly slot: number };

const CHANNELS: Record<SerialSide, number> = { in: 2, out: 6 };
const USER_SLOTS = 20;
/** The dialog's Get Now Gain law ends at 400 (+12 dB); the USB gain law reaches 400 as well. */
const RAW_MAX = 400;

function checkChannel(side: SerialSide, channel: number): void {
  if (!Number.isInteger(channel) || channel < 0 || channel >= CHANNELS[side]) {
    // The dialog documents 00…07; the unit leaves a channel beyond its own unanswered (2026-10-01_459).
    throw new RangeError(`${side} channel ${channel} is outside 0…${CHANNELS[side] - 1}`);
  }
}

function checkRaw(raw: number): void {
  if (!Number.isInteger(raw) || raw < 0 || raw > RAW_MAX) throw new RangeError(`volume raw ${raw} is outside 0…${RAW_MAX}`);
}

const sideByte = (side: SerialSide): number => (side === "in" ? 0 : 1);

function dataOf(request: SerialRequest): readonly [number, number, number, number] {
  switch (request.kind) {
    case "gainStep":
      checkChannel(request.side, request.channel);
      return [SERIAL_COMMAND.gainStep, sideByte(request.side), request.channel, request.down ? 1 : 0];
    case "mute":
      checkChannel(request.side, request.channel);
      return [SERIAL_COMMAND.mute, sideByte(request.side), request.channel, request.on ? 1 : 0];
    case "loadPreset":
      if (!Number.isInteger(request.slot) || request.slot < 0 || request.slot > USER_SLOTS) {
        throw new RangeError(`preset slot ${request.slot} is outside 0…${USER_SLOTS}`);
      }
      // Factory/User, then the slot counted from 0 within its kind: `01 00` = U01 (2026-10-01_463).
      return request.slot === 0 ? [SERIAL_COMMAND.loadPreset, 0, 0, 0] : [SERIAL_COMMAND.loadPreset, 1, request.slot - 1, 0];
    case "inputVolume":
    case "outputVolume":
      checkChannel(request.kind === "inputVolume" ? "in" : "out", request.channel);
      checkRaw(request.raw);
      return [SERIAL_COMMAND[request.kind], request.channel, request.raw >> 8, request.raw & 0xff];
    case "getGain":
    case "getMute":
      checkChannel(request.side, request.channel);
      return [SERIAL_COMMAND[request.kind], sideByte(request.side), request.channel, 0];
    case "getPreset":
      return [SERIAL_COMMAND.getPreset, 0, 0, 0];
  }
}

/** The nine request bytes for the unit at `address` (its `ID Number Select`, 1…254). */
export function encodeSerial(request: SerialRequest, address = 1): Uint8Array {
  if (!Number.isInteger(address) || address < 1 || address > 254) throw new RangeError(`address ${address} is outside 1…254`);
  const [command, d1, d2, d3] = dataOf(request);
  return new Uint8Array([0x7b, 0x7d, address, command, d1, d2, d3, 0x7d, 0x7b]);
}

/** How many answer bytes `request` gets — what a reader on the line waits for. */
export function serialAnswerLength(request: SerialRequest): number {
  switch (request.kind) {
    case "getGain":
      return 2;
    case "getMute":
      return 3;
    case "getPreset":
      return 1;
    default:
      return SERIAL_OK.length;
  }
}

/** Read the bare answer bytes against the request they answer. */
export function decodeSerialAnswer(request: SerialRequest, bytes: Uint8Array): Result<SerialAnswer> {
  if (bytes.length !== serialAnswerLength(request)) {
    return fail("answer-unexpected", `${request.kind} is answered with ${serialAnswerLength(request)} byte(s), got ${formatHex(bytes)}`, bytes);
  }
  switch (request.kind) {
    case "getGain":
      return ok({ kind: "gain", raw: ((bytes[0] ?? 0) << 8) | (bytes[1] ?? 0) });
    case "getMute": {
      const [side, channel, value] = [bytes[0], bytes[1], bytes[2]];
      if (side !== sideByte(request.side) || channel !== request.channel) {
        return fail("answer-unexpected", `get-mute echo ${formatHex(bytes.subarray(0, 2))} does not name the channel asked`, bytes);
      }
      if (value !== 0 && value !== 1) return fail("field-out-of-range", `mute value ${String(value)}`, bytes);
      return ok({ kind: "mute", side: request.side, channel: request.channel, on: value === 1 });
    }
    case "getPreset": {
      const slot = bytes[0] ?? 0;
      if (slot > USER_SLOTS) return fail("field-out-of-range", `current preset ${slot} beyond ${USER_SLOTS}`, bytes);
      return ok({ kind: "preset", slot });
    }
    default:
      if (bytes[0] !== SERIAL_OK[0] || bytes[1] !== SERIAL_OK[1]) {
        return fail("answer-unexpected", `${request.kind} answered ${formatHex(bytes)}, not 4f 4b`, bytes);
      }
      return ok({ kind: "ok" });
  }
}
