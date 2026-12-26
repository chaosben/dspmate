/**
 * t.racks DSP 206 — the 928-byte state image as device state, and back.
 *
 * Source: protocol/parameters.md, "State image layout", where every byte is a
 * field or an explicit `unknown` row. The same layout is what a slot read (`24` + `28`) returns and
 * what a slot write (`25`) sends.
 *
 * State is per block, not per parameter: a PEQ band is gain, frequency, Q,
 * type **and** its bypass bit, although the bit lives in a mask at the end of the image — so a band
 * reads the way the tool's `33` writes it. Values stay raw; scaling.ts converts them.
 *
 * `encodeImage(decodeImage(bytes))` gives `bytes` back for every image of the corpus (the corpus
 * test): the bytes without a meaning are carried in `unexplained` rather than assumed to be `00`, so
 * nothing about the layout is a guess that a round trip could hide.
 */

import { fail, ok, type Result } from "../result.ts";
import { GEQ_BANDS, PEQ_BANDS_INPUT, PEQ_BANDS_OUTPUT } from "./commands.ts";

export const IMAGE_LENGTH = 928;
export const INPUT_RECORD_BASE = [0x010, 0x09c] as const;
export const INPUT_RECORD_LENGTH = 140;
export const OUTPUT_RECORD_BASE = [0x128, 0x18c, 0x1f0, 0x254, 0x2b8, 0x31c] as const;
export const OUTPUT_RECORD_LENGTH = 100;

/** Offsets inside an input record (relative to its name). */
export const INPUT = {
  name: 0x00, gate: 0x08, geq: 0x10, peq: 0x4e, highPassIndex: 0x7e, lowPassIndex: 0x80, highPassType: 0x82,
  lowPassType: 0x83, gain: 0x84, polarity: 0x86, delay: 0x88, linkMask: 0x8a,
} as const;
/** Offsets inside an output record (relative to its name). */
export const OUTPUT = {
  name: 0x00, sources: 0x08, crosspointA: 0x0a, crosspointB: 0x0c, highPassIndex: 0x0e, lowPassIndex: 0x10,
  highPassType: 0x12, lowPassType: 0x13, peq: 0x14, compressor: 0x4a, limiter: 0x54, gain: 0x5c, polarity: 0x5e,
  delay: 0x60, linkMask: 0x62,
} as const;
/** Absolute offsets of the header and the trailing area. */
export const GLOBAL = {
  storeFlag: 0x001, presetName: 0x002, muteInputs: 0x380, muteOutputs: 0x382, peqBypass: 0x384, testToneMode: 0x394,
  testToneFrequency: 0x396, delayUnit: 0x398, eqBypassInputs: 0x39a, eqBypassOutputs: 0x39c, geqBypass: 0x39e,
} as const;
const PEQ_BAND_LENGTH = 6;

/**
 * The bytes no field explains (parameters.md, the `unknown` rows): `0x000`, the upper byte of every
 * one-byte field's 16-bit slot, and the limiter's `00 00` — carried as read, never interpreted.
 */
export const UNEXPLAINED_OFFSETS: readonly number[] = [
  0x000,
  ...INPUT_RECORD_BASE.flatMap((base) => [base + 0x87, base + 0x8b]),
  ...OUTPUT_RECORD_BASE.flatMap((base) => [base + 0x09, base + 0x58, base + 0x59, base + 0x5f, base + 0x63]),
  0x381, 0x383, 0x395, 0x397, 0x399, 0x39b, 0x39d, 0x39f,
];

export interface FilterState { readonly index: number; readonly type: number }
export interface PeqBandState {
  readonly gain: number; readonly index: number; readonly q: number; readonly type: number; readonly bypassed: boolean;
}
export interface GateState { readonly attack: number; readonly release: number; readonly hold: number; readonly threshold: number }
export interface CompressorState {
  readonly ratio: number; readonly attack: number; readonly release: number; readonly knee: number; readonly threshold: number;
}
export interface LimiterState { readonly attack: number; readonly release: number; readonly threshold: number }

interface ChannelState {
  /** 8 bytes, cp1252, `00`-padded — bytes, because the code page is the tool PC's. */
  readonly name: Uint8Array;
  readonly highPass: FilterState;
  readonly lowPass: FilterState;
  readonly peq: readonly PeqBandState[];
  readonly gain: number;
  readonly inverted: boolean;
  readonly delay: number;
  readonly linkMask: number;
  readonly muted: boolean;
  readonly eqBypassed: boolean;
}
export interface InputState extends ChannelState {
  readonly gate: GateState;
  readonly geq: readonly number[];
  readonly geqBypassed: boolean;
}
export interface OutputState extends ChannelState {
  /** Matrix source mask: bit 0 InA, bit 1 InB. */
  readonly sources: number;
  /** Crosspoint level from InA and from InB, raw on the gain law. */
  readonly crosspoint: readonly [number, number];
  readonly compressor: CompressorState;
  readonly limiter: LimiterState;
}
export interface DeviceState {
  /** `0x001`: `ff` for a slot the tool stored, `00` for `F00` or factory content. */
  readonly stored: boolean;
  /** 14 bytes ASCII, space-padded. */
  readonly presetName: Uint8Array;
  readonly inputs: readonly [InputState, InputState];
  readonly outputs: readonly OutputState[];
  readonly testTone: { readonly mode: number; readonly frequency: number };
  readonly delayUnit: number;
  /** The `unknown` bytes, offset → value as read. */
  readonly unexplained: ReadonlyMap<number, number>;
}

class Reader {
  private readonly bytes: Uint8Array;
  constructor(bytes: Uint8Array) { this.bytes = bytes; }
  u8(at: number): number { return this.bytes[at] ?? 0; }
  u16(at: number): number { return this.u8(at) | (this.u8(at + 1) << 8); }
  slice(at: number, length: number): Uint8Array { return this.bytes.slice(at, at + length); }
}

function filters(read: Reader, base: number, layout: typeof INPUT | typeof OUTPUT): Pick<ChannelState, "highPass" | "lowPass"> {
  return {
    highPass: { index: read.u16(base + layout.highPassIndex), type: read.u8(base + layout.highPassType) },
    lowPass: { index: read.u16(base + layout.lowPassIndex), type: read.u8(base + layout.lowPassType) },
  };
}

function peqBands(read: Reader, at: number, count: number, bypassMask: number): PeqBandState[] {
  return Array.from({ length: count }, (_, band) => {
    const o = at + PEQ_BAND_LENGTH * band;
    return { gain: read.u16(o), index: read.u16(o + 2), q: read.u8(o + 4), type: read.u8(o + 5), bypassed: (bypassMask & (1 << band)) !== 0 };
  });
}

const bit = (mask: number, n: number): boolean => (mask & (1 << n)) !== 0;

/** Decode a full image. */
export function decodeImage(bytes: Uint8Array): Result<DeviceState> {
  if (bytes.length !== IMAGE_LENGTH) return fail("data-length", `a state image is ${IMAGE_LENGTH} bytes, got ${bytes.length}`, bytes);
  const read = new Reader(bytes);
  const flag = read.u8(GLOBAL.storeFlag);
  if (flag !== 0x00 && flag !== 0xff) return fail("field-out-of-range", `store flag ${flag} is neither 00 nor ff`, bytes);
  const muteIn = read.u8(GLOBAL.muteInputs);
  const muteOut = read.u8(GLOBAL.muteOutputs);
  const eqIn = read.u8(GLOBAL.eqBypassInputs);
  const eqOut = read.u8(GLOBAL.eqBypassOutputs);
  const geqBypass = read.u8(GLOBAL.geqBypass);
  const peqBypass = (channel: number): number => read.u16(GLOBAL.peqBypass + 2 * channel);

  const input = (n: 0 | 1): InputState => {
    const base = INPUT_RECORD_BASE[n];
    const g = base + INPUT.gate;
    return {
      name: read.slice(base + INPUT.name, 8),
      gate: { attack: read.u16(g), release: read.u16(g + 2), hold: read.u16(g + 4), threshold: read.u16(g + 6) },
      geq: Array.from({ length: GEQ_BANDS }, (_, band) => read.u16(base + INPUT.geq + 2 * band)),
      geqBypassed: bit(geqBypass, n),
      ...filters(read, base, INPUT),
      peq: peqBands(read, base + INPUT.peq, PEQ_BANDS_INPUT, peqBypass(n)),
      gain: read.u16(base + INPUT.gain),
      inverted: read.u8(base + INPUT.polarity) === 1,
      delay: read.u16(base + INPUT.delay),
      linkMask: read.u8(base + INPUT.linkMask),
      muted: bit(muteIn, n),
      eqBypassed: bit(eqIn, n),
    };
  };
  const outputs = OUTPUT_RECORD_BASE.map((base, n): OutputState => {
    const c = base + OUTPUT.compressor;
    const l = base + OUTPUT.limiter;
    return {
      name: read.slice(base + OUTPUT.name, 8),
      sources: read.u8(base + OUTPUT.sources),
      crosspoint: [read.u16(base + OUTPUT.crosspointA), read.u16(base + OUTPUT.crosspointB)],
      ...filters(read, base, OUTPUT),
      peq: peqBands(read, base + OUTPUT.peq, PEQ_BANDS_OUTPUT, peqBypass(2 + n)),
      compressor: { ratio: read.u16(c), attack: read.u16(c + 2), release: read.u16(c + 4), knee: read.u16(c + 6), threshold: read.u16(c + 8) },
      limiter: { attack: read.u16(l), release: read.u16(l + 2), threshold: read.u16(l + 6) },
      gain: read.u16(base + OUTPUT.gain),
      inverted: read.u8(base + OUTPUT.polarity) === 1,
      delay: read.u16(base + OUTPUT.delay),
      linkMask: read.u8(base + OUTPUT.linkMask),
      muted: bit(muteOut, n),
      eqBypassed: bit(eqOut, n),
    };
  });
  for (const channel of [...[0, 1].map((n) => read.u8(INPUT_RECORD_BASE[n as 0 | 1] + INPUT.polarity)),
    ...OUTPUT_RECORD_BASE.map((base) => read.u8(base + OUTPUT.polarity))]) {
    if (channel > 1) return fail("field-out-of-range", `polarity byte ${channel} is neither 00 nor 01`, bytes);
  }
  return ok({
    stored: flag === 0xff,
    presetName: read.slice(GLOBAL.presetName, 14),
    inputs: [input(0), input(1)],
    outputs,
    testTone: { mode: read.u8(GLOBAL.testToneMode), frequency: read.u8(GLOBAL.testToneFrequency) },
    delayUnit: read.u8(GLOBAL.delayUnit),
    unexplained: new Map(UNEXPLAINED_OFFSETS.map((offset) => [offset, read.u8(offset)])),
  });
}

class Writer {
  readonly bytes = new Uint8Array(IMAGE_LENGTH);
  u8(at: number, value: number): void { this.bytes[at] = value; }
  u16(at: number, value: number): void { this.bytes[at] = value & 0xff; this.bytes[at + 1] = value >> 8; }
  set(at: number, value: Uint8Array): void { this.bytes.set(value, at); }
}

const maskOf = (flags: readonly boolean[]): number => flags.reduce((mask, on, n) => (on ? mask | (1 << n) : mask), 0);

function writeChannel(write: Writer, base: number, layout: typeof INPUT | typeof OUTPUT, state: ChannelState): void {
  write.set(base + layout.name, state.name);
  write.u16(base + layout.highPassIndex, state.highPass.index);
  write.u8(base + layout.highPassType, state.highPass.type);
  write.u16(base + layout.lowPassIndex, state.lowPass.index);
  write.u8(base + layout.lowPassType, state.lowPass.type);
  state.peq.forEach((band, n) => {
    const o = base + layout.peq + PEQ_BAND_LENGTH * n;
    write.u16(o, band.gain);
    write.u16(o + 2, band.index);
    write.u8(o + 4, band.q);
    write.u8(o + 5, band.type);
  });
  write.u16(base + layout.gain, state.gain);
  write.u8(base + layout.polarity, state.inverted ? 1 : 0);
  write.u16(base + layout.delay, state.delay);
  write.u8(base + layout.linkMask, state.linkMask);
}

/** The image bytes of a state — what a slot write (`25`) would carry. */
export function encodeImage(state: DeviceState): Uint8Array {
  const write = new Writer();
  write.u8(GLOBAL.storeFlag, state.stored ? 0xff : 0x00);
  write.set(GLOBAL.presetName, state.presetName);
  state.inputs.forEach((input, n) => {
    const base = INPUT_RECORD_BASE[n as 0 | 1];
    writeChannel(write, base, INPUT, input);
    const g = base + INPUT.gate;
    write.u16(g, input.gate.attack);
    write.u16(g + 2, input.gate.release);
    write.u16(g + 4, input.gate.hold);
    write.u16(g + 6, input.gate.threshold);
    input.geq.forEach((gain, band) => write.u16(base + INPUT.geq + 2 * band, gain));
  });
  state.outputs.forEach((output, n) => {
    const base = OUTPUT_RECORD_BASE[n] ?? 0;
    writeChannel(write, base, OUTPUT, output);
    write.u8(base + OUTPUT.sources, output.sources);
    write.u16(base + OUTPUT.crosspointA, output.crosspoint[0]);
    write.u16(base + OUTPUT.crosspointB, output.crosspoint[1]);
    const c = base + OUTPUT.compressor;
    const { ratio, attack, release, knee, threshold } = output.compressor;
    [ratio, attack, release, knee, threshold].forEach((value, k) => write.u16(c + 2 * k, value));
    const l = base + OUTPUT.limiter;
    write.u16(l, output.limiter.attack);
    write.u16(l + 2, output.limiter.release);
    write.u16(l + 6, output.limiter.threshold);
  });
  const channels: readonly ChannelState[] = [...state.inputs, ...state.outputs];
  write.u8(GLOBAL.muteInputs, maskOf(state.inputs.map((input) => input.muted)));
  write.u8(GLOBAL.muteOutputs, maskOf(state.outputs.map((output) => output.muted)));
  channels.forEach((channel, n) => write.u16(GLOBAL.peqBypass + 2 * n, maskOf(channel.peq.map((band) => band.bypassed))));
  write.u8(GLOBAL.testToneMode, state.testTone.mode);
  write.u8(GLOBAL.testToneFrequency, state.testTone.frequency);
  write.u8(GLOBAL.delayUnit, state.delayUnit);
  write.u8(GLOBAL.eqBypassInputs, maskOf(state.inputs.map((input) => input.eqBypassed)));
  write.u8(GLOBAL.eqBypassOutputs, maskOf(state.outputs.map((output) => output.eqBypassed)));
  write.u8(GLOBAL.geqBypass, maskOf(state.inputs.map((input) => input.geqBypassed)));
  for (const [offset, value] of state.unexplained) write.u8(offset, value);
  return write.bytes;
}
