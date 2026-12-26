/**
 * PHONIC i2600 — the working block `0x0040`…`0x027f` as device state, and back.
 *
 * Source: protocol/parameters.md. State is per block, wherever the device
 * keeps the pieces: an output's gain has its high byte in the trailing block, its compressor makeup sits
 * in an input record's tail, mute and EQ bypass are bits of bytes all channels share, and a PEQ band's
 * bypass is a bit of a byte its strip's bands share. Values stay raw; scaling.ts converts them.
 *
 * `encodeImage(decodeImage(bytes))` gives `bytes` back for every image of the corpus: what no field
 * explains is carried in `unexplained`, never assumed to be `00`. The same 576 bytes are a preset slot's
 * content, so a slot decodes here too.
 */

import { fail, ok, type Result } from "../result.ts";
import { INPUT_RECORD_A, INPUT_RECORD_B, OUTPUT_RECORD_BASE, OUTPUT_RECORD_COUNT, OUTPUT_RECORD_LENGTH } from "./memory-map.ts";

export const IMAGE_BASE = INPUT_RECORD_A;
export const IMAGE_LENGTH = 576;
/** The four sensitivity presets — device state outside the working block, not preset content. */
export const SENSITIVITY_BASE = 0x0034;
export const PRESET_NAME_LENGTH = 16;

const NOTCH_COUNT = 7;

// --- codecs: one description, both directions ----------------------------------------------------

interface Codec<T> {
  read(bytes: Uint8Array, base: number): T;
  write(bytes: Uint8Array, base: number, value: T): void;
}
type ValueOf<C> = C extends Codec<infer T> ? T : never;

class UnknownValue extends Error {}

const u8 = (offset: number): Codec<number> => ({
  read: (bytes, base) => bytes[base + offset] ?? 0,
  write: (bytes, base, value) => void (bytes[base + offset] = value),
});
/** Big-endian, as everywhere on this device. */
const u16 = (offset: number): Codec<number> => ({
  read: (bytes, base) => ((bytes[base + offset] ?? 0) << 8) | (bytes[base + offset + 1] ?? 0),
  write(bytes, base, value) {
    bytes[base + offset] = value >> 8;
    bytes[base + offset + 1] = value & 0xff;
  },
});
const flag = (offset: number): Codec<boolean> => ({
  read(bytes, base) {
    const value = bytes[base + offset] ?? 0;
    if (value > 1) throw new UnknownValue(`the flag at 0x${(IMAGE_BASE + base + offset).toString(16)} is ${value}, neither 00 nor 01`);
    return value === 1;
  },
  write: (bytes, base, value) => void (bytes[base + offset] = value ? 1 : 0),
});
const text = (offset: number, length: number): Codec<Uint8Array> => ({
  read: (bytes, base) => bytes.slice(base + offset, base + offset + length),
  write: (bytes, base, value) => bytes.set(value, base + offset),
});
const list = <T>(offset: number, stride: number, count: number, item: Codec<T>): Codec<readonly T[]> => ({
  read: (bytes, base) => Array.from({ length: count }, (_, n) => item.read(bytes, base + offset + n * stride)),
  write: (bytes, base, values) => values.forEach((value, n) => item.write(bytes, base + offset + n * stride, value)),
});
function block<V extends object>(fields: { readonly [K in keyof V]: Codec<V[K]> }): Codec<Readonly<V>> {
  const entries = Object.entries(fields) as [keyof V & string, Codec<V[keyof V]>][];
  return {
    read: (bytes, base) => Object.fromEntries(entries.map(([name, codec]) => [name, codec.read(bytes, base)])) as V,
    write: (bytes, base, value) => entries.forEach(([name, codec]) => codec.write(bytes, base, value[name])),
  };
}

const delay = (offset: number) => block({ coarse: u16(offset), fine: u8(offset + 2) });
const peqBand = block({ type: u8(0), frequency: u16(1), q: u8(3), gain: u8(4) });
const filter = (offset: number) =>
  block({ frequency1: u16(offset), type: u8(offset + 2), q1: u8(offset + 3), frequency2: u16(offset + 4), q2: u8(offset + 6) });

/** Input record, offsets from `0x0040` / `0x00a8`. */
const inputRecord = block({
  source: u8(0x00),
  gain: u16(0x01),
  delay: delay(0x03),
  gate: block({ bypassed: flag(0x06), threshold: u8(0x07), release: u8(0x08), attack: u8(0x09) }),
  agc: block({
    bypassed: flag(0x0a), expTime: u8(0x0b), cmpTime: u8(0x0c), expThreshold: u8(0x0d), cmpThreshold: u8(0x0e),
    holdThreshold: u8(0x0f), expRatio: u8(0x10), cmpRatio: u8(0x11),
  }),
  /** `0` = the GEQ is active, `1` = the PEQ. The other one keeps its values. */
  eqMode: u8(0x12),
  /** `0` = the feedback eliminator is active, `1` = the sub-harmonics. */
  subFbkSelector: u8(0x13),
  geq: list(0x14, 1, 15, u8(0)),
  peq: list(0x23, 5, 7, peqBand),
  eliminator: block({ active: flag(0x47), notchFix: u8(0x48), type: u8(0x49), liveLift: flag(0x4a), liftAfter: u8(0x4b) }),
  /** Written by the device while its hunt runs. `third`: `00` unused, `07` once placed, meaning open. */
  notches: list(0x4c, 3, NOTCH_COUNT, block({ frequency: u16(0), third: u8(2) })),
  /** Bit k = notch k + 1 is inserted. Written by the device, cleared by `clearNotches`. */
  activeNotches: u8(0x61),
  subHarmonics: block({ bypassed: flag(0x62), mix: u8(0x63), filter: u8(0x64) }),
});
const INPUT_PEQ_BYPASS = 0x46;
const INPUT_MAKEUP = 0x65;

/** Output record, offsets from `0x0110 + k·0x38`; `gain` is its low byte only. */
const outputRecord = block({
  source: u8(0x00),
  gain: u8(0x01),
  limiter: block({ attack: u8(0x02), release: u8(0x03), amplitude: u8(0x04) }),
  delay: delay(0x05),
  inverted: flag(0x08),
  compressor: block({ threshold: u8(0x09), ratio: u8(0x0a), knee: u8(0x0b), release: u8(0x0c), attack: u8(0x0d) }),
  highPass: filter(0x0e),
  lowPass: filter(0x15),
  peq: list(0x1c, 5, 4, peqBand),
  name: text(0x32, 6),
});
const OUTPUT_PEQ_BYPASS = 0x30;

/** The trailing block, offsets from the image's start. */
const at = (address: number): number => address - IMAGE_BASE;
const globals = block({
  presetName: text(at(0x0260), PRESET_NAME_LENGTH),
  /** `0` = Dual Mono, `1` = Stereo. */
  inputMode: u8(at(0x0279)),
  toneGenerator: block({ frequency: u8(at(0x027b)), level: u8(at(0x027c)) }),
  /** A slot's probe byte; a recall brings it into the working block. */
  presetMarker: u8(at(0x027f)),
});
const GAIN_HIGH = at(0x0270);
const EQ_BYPASS_MASK = at(0x0278);
const MUTE_MASK = at(0x027a);

// --- state ---------------------------------------------------------------------------------------

export type PeqBandState = ValueOf<typeof peqBand> & { readonly bypassed: boolean };
export type FilterState = ValueOf<ReturnType<typeof filter>>;
interface ChannelState { readonly muted: boolean; readonly eqBypassed: boolean; readonly peq: readonly PeqBandState[] }
export type InputState = Omit<ValueOf<typeof inputRecord>, "peq"> & ChannelState;
export type OutputState = Omit<ValueOf<typeof outputRecord>, "peq"> & ChannelState & {
  /** Compressor makeup. */
  readonly makeup: number;
};
export type Sensitivity = readonly [speech: number, lowMusic: number, midMusic: number, highMusic: number];
export type DeviceState = ValueOf<typeof globals> & {
  readonly inputs: readonly [InputState, InputState];
  readonly outputs: readonly OutputState[];
  readonly sensitivity: Sensitivity;
  /** Image offset → the bits read there that no field explains. */
  readonly unexplained: ReadonlyMap<number, number>;
  /**
   * The cell-2 Q the last `0x19` left for the next crossover write — device state no address shows, so it is
   * `undefined` after a read.
   */
  readonly heldCellQ: number | undefined;
};

const INPUT_BASES = [at(INPUT_RECORD_A), at(INPUT_RECORD_B)] as const;
const OUTPUT_BASES = Array.from({ length: OUTPUT_RECORD_COUNT }, (_, k) => at(OUTPUT_RECORD_BASE + k * OUTPUT_RECORD_LENGTH));
const makeupOffset = (output: number): number => INPUT_BASES[output < 3 ? 0 : 1] + INPUT_MAKEUP + (output % 3);

/** Image offset → the bits without a meaning (parameters.md, the `unknown` rows and unused mask bits). */
export const UNEXPLAINED_BITS: ReadonlyMap<number, number> = new Map([
  ...INPUT_BASES.map((base) => [base + INPUT_PEQ_BYPASS, 0x80] as const),
  ...OUTPUT_BASES.flatMap((base) => [[base + OUTPUT_PEQ_BYPASS, 0xf0] as const, [base + 0x31, 0xff] as const]),
  ...[0x0276, 0x0277, 0x027d, 0x027e].map((address) => [at(address), 0xff] as const),
]);

/** Image offsets the device writes by itself while an eliminator hunts: the notch slots and their mask. */
export const DEVICE_WRITTEN_OFFSETS: readonly number[] = INPUT_BASES.flatMap((base) => Array.from({ length: 0x61 - 0x4c + 1 }, (_, n) => base + 0x4c + n));

const bit = (mask: number, n: number): boolean => (mask & (1 << n)) !== 0;
const maskOf = (flags: readonly boolean[]): number => flags.reduce((mask, on, n) => (on ? mask | (1 << n) : mask), 0);

/** The `EQ Byp` byte: bit n = channel n. The write command carries all eight, too. */
export const eqBypassMask = (state: DeviceState): number => maskOf([...state.inputs, ...state.outputs].map((c) => c.eqBypassed));

export function decodeImage(bytes: Uint8Array, sensitivity: Uint8Array): Result<DeviceState> {
  if (bytes.length !== IMAGE_LENGTH) return fail("data-length", `the working block is ${IMAGE_LENGTH} bytes, got ${bytes.length}`, bytes);
  if (sensitivity.length !== 4) return fail("data-length", `the sensitivity block is 4 bytes, got ${sensitivity.length}`, sensitivity);
  const byte = (offset: number): number => bytes[offset] ?? 0;
  const channelBits = (channel: number) => ({ muted: bit(byte(MUTE_MASK), channel), eqBypassed: bit(byte(EQ_BYPASS_MASK), channel) });
  const withBypass = (bands: readonly ValueOf<typeof peqBand>[], mask: number): PeqBandState[] => bands.map((band, n) => ({ ...band, bypassed: bit(mask, n) }));
  const input = (n: 0 | 1): InputState => {
    const record = inputRecord.read(bytes, INPUT_BASES[n]);
    return { ...record, ...channelBits(n), peq: withBypass(record.peq, byte(INPUT_BASES[n] + INPUT_PEQ_BYPASS)) };
  };
  try {
    return ok({
      ...globals.read(bytes, 0),
      inputs: [input(0), input(1)],
      outputs: OUTPUT_BASES.map((base, k): OutputState => {
        const record = outputRecord.read(bytes, base);
        return {
          ...record,
          ...channelBits(2 + k),
          gain: (byte(GAIN_HIGH + k) << 8) | record.gain,
          makeup: byte(makeupOffset(k)),
          peq: withBypass(record.peq, byte(base + OUTPUT_PEQ_BYPASS)),
        };
      }),
      sensitivity: [sensitivity[0] ?? 0, sensitivity[1] ?? 0, sensitivity[2] ?? 0, sensitivity[3] ?? 0],
      unexplained: new Map([...UNEXPLAINED_BITS].map(([offset, bits]) => [offset, byte(offset) & bits])),
      heldCellQ: undefined,
    });
  } catch (error) {
    if (error instanceof UnknownValue) return fail("field-out-of-range", error.message, bytes);
    throw error;
  }
}

/** The working block of a state — also what a store writes into a slot, name and marker apart. */
export function encodeImage(state: DeviceState): Uint8Array {
  const bytes = new Uint8Array(IMAGE_LENGTH);
  globals.write(bytes, 0, state);
  state.inputs.forEach((input, n) => {
    const base = INPUT_BASES[n as 0 | 1];
    inputRecord.write(bytes, base, input);
    bytes[base + INPUT_PEQ_BYPASS] = maskOf(input.peq.map((band) => band.bypassed));
  });
  state.outputs.forEach((output, k) => {
    const base = OUTPUT_BASES[k] ?? 0;
    outputRecord.write(bytes, base, { ...output, gain: output.gain & 0xff });
    bytes[GAIN_HIGH + k] = output.gain >> 8;
    bytes[makeupOffset(k)] = output.makeup;
    bytes[base + OUTPUT_PEQ_BYPASS] = maskOf(output.peq.map((band) => band.bypassed));
  });
  bytes[MUTE_MASK] = maskOf([...state.inputs, ...state.outputs].map((c) => c.muted));
  bytes[EQ_BYPASS_MASK] = eqBypassMask(state);
  for (const [offset, value] of state.unexplained) bytes[offset] = (bytes[offset] ?? 0) | value;
  return bytes;
}
