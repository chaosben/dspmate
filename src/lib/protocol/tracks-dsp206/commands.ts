/**
 * t.racks DSP 206 — every request the original tool sends, as typed values, and back to bytes.
 *
 * Source: protocol/frames.md, "Command table" and one section per write.
 * Each request kind is one row of `LAYOUTS`: its command byte and the fields of its data, in wire
 * order, with the range the tool reaches. Encoding and decoding both read that one table, so a
 * layout cannot drift between the two directions; the corpus test holds them to the bytes by
 * re-encoding every `tx` frame of every capture.
 *
 * Ranges are the tool's, probed at its stops (parameters.md). A value beyond one is **refused** on
 * decode (`field-out-of-range`) and throws on encode: a value past a control's stop is an
 * experiment, never something a decoder quietly accepts. Raw values stay raw here; the
 * physical laws are in scaling.ts.
 *
 * Two fields are carried without a meaning: the limiter frame's `00 00` (`unknown58`, the image's
 * output record + `0x58`), and the `1a` record, whose fields are unknown but for the password (frames.md, "`19` record").
 */

import { fail, ok, type Result } from "../result.ts";
import { formatHex } from "../hex.ts";
import { checksumOf, DLE, ETX, REPORT_LENGTH, STX, type Frame } from "./frame.ts";
import { DELAY, EQ_GAIN, FREQUENCY_INDEX_MAX, GAIN_RAW_MAX, CROSSPOINT_RAW_MAX, PEQ_Q_INDEX_MAX } from "./scaling.ts";

// --- channels ------------------------------------------------------------------------------------

/** Channel byte → name (frames.md, "Channel byte"): `00` InA, `01` InB, `02`…`07` Out1…Out6. */
export const CHANNEL_NAMES = ["InA", "InB", "Out1", "Out2", "Out3", "Out4", "Out5", "Out6"] as const;
export type ChannelName = (typeof CHANNEL_NAMES)[number];
export const INPUT_CHANNELS = [0, 1] as const;
export const OUTPUT_CHANNELS = [2, 3, 4, 5, 6, 7] as const;
export const isInput = (channel: number): boolean => channel === 0 || channel === 1;
export const isOutput = (channel: number): boolean => channel >= 2 && channel <= 7;

/** Bands per channel side: inputs 8, outputs 9 (tool display). */
export const PEQ_BANDS_INPUT = 8;
export const PEQ_BANDS_OUTPUT = 9;
export const GEQ_BANDS = 31;
/** Image blocks the connect reads (`27 k`) and a slot read returns (`28 k`). */
export const IMAGE_BLOCKS = 19;
/** User slots `U01`…`U20`. */
export const USER_SLOTS = 20;

// --- request kinds -------------------------------------------------------------------------------

type U8 = { readonly kind: "u8"; readonly min: number; readonly max: number };
type U16 = { readonly kind: "u16le"; readonly min: number; readonly max: number };
type U16BE = { readonly kind: "u16be"; readonly min: number; readonly max: number };
type Bytes = { readonly kind: "bytes"; readonly length: number };
type FieldType = U8 | U16 | U16BE | Bytes;

const u8 = (min: number, max: number): U8 => ({ kind: "u8", min, max });
const u16 = (min: number, max: number): U16 => ({ kind: "u16le", min, max });
/** The one big-endian field: the PTS time (`2e`), as the `19` record and `2c` carry it. */
const u16be = (min: number, max: number): U16BE => ({ kind: "u16be", min, max });
const bytes = (length: number): Bytes => ({ kind: "bytes", length });
const flag = u8(0, 1);
const channel = u8(0, 7);
const input = u8(0, 1);
const output = u8(2, 7);

/**
 * Every request the tool sends: command byte and data fields. The order of the keys is the wire
 * order. A key's name is the property it becomes on the decoded request.
 */
export const LAYOUTS = {
  // session
  poll: { command: 0x40, fields: {} },
  connect: { command: 0x10, fields: {} },
  identify: { command: 0x13, fields: {} },
  lockState: { command: 0x2c, fields: {} },
  storeFlags: { command: 0x22, fields: {} },
  currentPreset: { command: 0x14, fields: {} },
  presetName: { command: 0x29, fields: { slot: u8(0, USER_SLOTS - 1) } },
  imageBlock: { command: 0x27, fields: { block: u8(0, IMAGE_BLOCKS - 1) } },
  endConnect: { command: 0x12, fields: {} },
  disconnect: { command: 0x11, fields: {} },
  // per-channel writes
  gain: { command: 0x34, fields: { channel, raw: u16(0, GAIN_RAW_MAX) } },
  mute: { command: 0x35, fields: { channel, on: flag } },
  polarity: { command: 0x36, fields: { channel, inverted: flag } },
  delay: { command: 0x38, fields: { channel, raw: u16(DELAY.rawMin, DELAY.rawMax) } },
  routing: { command: 0x3a, fields: { channel: output, sources: u8(0, 3) } },
  crosspoint: { command: 0x41, fields: { channel: output, input, raw: u16(0, CROSSPOINT_RAW_MAX) } },
  highPass: { command: 0x32, fields: { channel, index: u16(0, FREQUENCY_INDEX_MAX), type: u8(0, 20) } },
  lowPass: { command: 0x31, fields: { channel, index: u16(0, FREQUENCY_INDEX_MAX), type: u8(0, 20) } },
  peqBand: {
    command: 0x33,
    fields: {
      channel, band: u8(0, PEQ_BANDS_OUTPUT - 1), gain: u16(EQ_GAIN.rawMin, EQ_GAIN.rawMax),
      index: u16(0, FREQUENCY_INDEX_MAX), q: u8(0, PEQ_Q_INDEX_MAX), type: u8(0, 8), bypassed: flag,
    },
  },
  eqBypass: { command: 0x3c, fields: { channel, bypassed: flag } },
  geqBand: { command: 0x48, fields: { channel: input, band: u8(0, GEQ_BANDS - 1), gain: u16(EQ_GAIN.rawMin, EQ_GAIN.rawMax) } },
  geqBypass: { command: 0x49, fields: { channel: input, bypassed: flag } },
  channelName: { command: 0x3d, fields: { channel, name: bytes(8) } },
  gate: { command: 0x3e, fields: { channel: input, attack: u16(0, 998), release: u16(9, 2999), hold: u16(9, 998), threshold: u16(0, 180) } },
  compressor: {
    command: 0x30,
    fields: { channel: output, ratio: u16(0, 15), attack: u16(0, 998), release: u16(9, 2999), knee: u16(0, 12), threshold: u16(0, 220) },
  },
  limiter: { command: 0x3f, fields: { channel: output, attack: u16(0, 998), release: u16(9, 2999), unknown58: u16(0, 0), threshold: u16(0, 220) } },
  linkMask: { command: 0x3b, fields: { channel, mask: u8(0, 0x3f) } },
  copy: { command: 0x2a, fields: { source: channel, destination: channel } },
  // global writes
  delayUnit: { command: 0x15, fields: { unit: u8(0, 2) } },
  testTone: { command: 0x39, fields: { mode: u8(0, 3), frequency: u8(0, 30) } },
  // presets
  recall: { command: 0x20, fields: { slot: u8(0, USER_SLOTS) } },
  storeName: { command: 0x26, fields: { name: bytes(14) } },
  store: { command: 0x21, fields: { slot: u8(1, USER_SLOTS) } },
  // tool files and the device record
  recordRead: { command: 0x19, fields: { selector: bytes(3) } },
  slotSelect: { command: 0x24, fields: { slot: u8(1, USER_SLOTS + 1) } },
  slotBlock: { command: 0x28, fields: { block: u8(0, IMAGE_BLOCKS - 1) } },
  downloadStart: { command: 0x23, fields: {} },
  recordWrite: { command: 0x1a, fields: { record: bytes(20) } },
  slotWrite: { command: 0x25, fields: { block: u8(0, IMAGE_BLOCKS - 1), slot: u8(0, USER_SLOTS - 1), bytes: bytes(50) } },
  reboot: { command: 0x04, fields: {} },
  // lock
  lock: { command: 0x2f, fields: { password: bytes(4) } },
  // selector `00` = the unit lock (`UnLock Setting`), `01` = an expired PTS (`PTS Setting`)
  unlock: { command: 0x2d, fields: { selector: u8(0, 1), password: bytes(4) } },
  // the hidden `PTS Setup` (Help → PtsSetup, reached by its WM_COMMAND, or opened by the tool after a PTS
  // unlock): password, time, on/off; the time's range is not probed — the tool's field holds four digits,
  // 2, 9998 and 9999 were sent (frames.md, `2e`)
  ptsSetup: { command: 0x2e, fields: { password: bytes(4), time: u16be(0, 0xffff), enabled: flag } },
} as const satisfies Record<string, { command: number; fields: Record<string, FieldType> }>;

export type RequestKind = keyof typeof LAYOUTS;
type FieldValue<F> = F extends Bytes ? Uint8Array : number;
type RequestOf<K extends RequestKind> = { readonly kind: K } & {
  readonly [P in keyof (typeof LAYOUTS)[K]["fields"]]: FieldValue<(typeof LAYOUTS)[K]["fields"][P]>;
};
/** One request of the tool, decoded. */
export type Request = { [K in RequestKind]: RequestOf<K> }[RequestKind];

const KIND_BY_COMMAND = new Map<number, RequestKind>(
  (Object.keys(LAYOUTS) as RequestKind[]).map((kind) => [LAYOUTS[kind].command, kind]),
);

/** The request kind a command byte stands for, or `undefined` for a command no capture has shown. */
export function requestKindOf(command: number): RequestKind | undefined {
  return KIND_BY_COMMAND.get(command);
}

function fieldLength(type: FieldType): number {
  return type.kind === "u8" ? 1 : type.kind === "u16le" || type.kind === "u16be" ? 2 : type.length;
}

function dataLength(kind: RequestKind): number {
  return Object.values(LAYOUTS[kind].fields as Record<string, FieldType>).reduce((sum, type) => sum + fieldLength(type), 0);
}

/** Per-kind rules the field table cannot state on its own. */
function crossCheck(request: Request): string | undefined {
  switch (request.kind) {
    case "peqBand":
      if (isInput(request.channel) && request.band >= PEQ_BANDS_INPUT) return `input band ${request.band} beyond ${PEQ_BANDS_INPUT}`;
      return undefined;
    case "linkMask":
      if (isInput(request.channel) && request.mask > 0x03) return `input link mask ${request.mask} beyond InA|InB`;
      return undefined;
    case "copy":
      if (isInput(request.source) !== isInput(request.destination)) return "a copy stays on one side";
      return undefined;
    default:
      return undefined;
  }
}

/** Decode the request a tool frame carries. The data bytes are copied. */
export function decodeRequest(frame: Frame): Result<Request> {
  const kind = requestKindOf(frame.command);
  if (kind === undefined) {
    return fail("unknown-command", `command ${frame.command.toString(16).padStart(2, "0")} is not a tool request seen so far`, frame.bytes);
  }
  const expected = dataLength(kind);
  if (frame.data.length !== expected) {
    return fail("data-length", `${kind} carries ${expected} data byte(s), got ${frame.data.length}`, frame.bytes);
  }
  const request: Record<string, unknown> = { kind };
  let at = 0;
  for (const [name, type] of Object.entries(LAYOUTS[kind].fields as Record<string, FieldType>)) {
    if (type.kind === "bytes") {
      request[name] = frame.data.slice(at, at + type.length);
    } else {
      const low = frame.data[at] ?? 0;
      const high = frame.data[at + 1] ?? 0;
      const value = type.kind === "u8" ? low : type.kind === "u16be" ? (low << 8) | high : low | (high << 8);
      if (value < type.min || value > type.max) {
        return fail("field-out-of-range", `${kind}.${name} = ${value} is outside ${type.min}…${type.max}`, frame.bytes);
      }
      request[name] = value;
    }
    at += fieldLength(type);
  }
  const typed = request as Request;
  const problem = crossCheck(typed);
  return problem === undefined ? ok(typed) : fail("field-out-of-range", `${kind}: ${problem}`, frame.bytes);
}

/** The PC's address in every frame. */
export const PC_ADDRESS = 0x00;
/** The device ID a unit has unless `ID Number Select` was changed at its panel. */
export const DEFAULT_DEVICE_ID = 0x01;

/** The request frame `10 02 00 <deviceId> <n> <command> <data> 10 03 <xor>`, without the report's padding. */
export function encodeFrame(command: number, data: Uint8Array, deviceId = DEFAULT_DEVICE_ID): Uint8Array {
  if (!Number.isInteger(deviceId) || deviceId < 1 || deviceId > 254) throw new RangeError(`device ID ${deviceId} is outside 1…254`);
  const frame = new Uint8Array(data.length + 9);
  frame.set([DLE, STX, PC_ADDRESS, deviceId, data.length + 1, command]);
  frame.set(data, 6);
  frame.set([DLE, ETX], 6 + data.length);
  frame[frame.length - 1] = checksumOf(frame.subarray(0, frame.length - 1));
  return frame;
}

/** A frame padded with `00` to the 64-byte HID report. The tool pads with stale buffer bytes; the device ignores them. */
export function toReport(frame: Uint8Array): Uint8Array {
  if (frame.length > REPORT_LENGTH) throw new RangeError(`a ${frame.length}-byte frame does not fit a report`);
  const report = new Uint8Array(REPORT_LENGTH);
  report.set(frame);
  return report;
}

/** Encode a request as the tool would send it to `deviceId`. Throws on a value the tool cannot reach. */
export function encodeRequest(request: Request, deviceId = DEFAULT_DEVICE_ID): Uint8Array {
  const layout = LAYOUTS[request.kind];
  const data = new Uint8Array(dataLength(request.kind));
  const values = request as unknown as Record<string, unknown>;
  let at = 0;
  for (const [name, type] of Object.entries(layout.fields as Record<string, FieldType>)) {
    const value = values[name];
    if (type.kind === "bytes") {
      if (!(value instanceof Uint8Array) || value.length !== type.length) {
        throw new RangeError(`${request.kind}.${name} must be ${type.length} byte(s)`);
      }
      data.set(value, at);
    } else {
      if (typeof value !== "number" || !Number.isInteger(value) || value < type.min || value > type.max) {
        throw new RangeError(`${request.kind}.${name} = ${String(value)} is outside ${type.min}…${type.max}`);
      }
      if (type.kind === "u16be") {
        data[at] = value >> 8;
        data[at + 1] = value & 0xff;
      } else {
        data[at] = value & 0xff;
        if (type.kind === "u16le") data[at + 1] = value >> 8;
      }
    }
    at += fieldLength(type);
  }
  const problem = crossCheck(request);
  if (problem !== undefined) throw new RangeError(`${request.kind}: ${problem}`);
  return encodeFrame(layout.command, data, deviceId);
}

/** `formatHex` of a request's frame — the form a golden test compares against a capture line. */
export function requestHex(request: Request): string {
  return formatHex(encodeRequest(request));
}
