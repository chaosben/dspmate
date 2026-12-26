/**
 * PHONIC i2600 — every request the original tool sends, as raw values, and back to bytes.
 *
 * Source: protocol/frames.md, one section per command. Each kind is one row of
 * `LAYOUTS`: its command byte and where each field sits in the 8 payload bytes. Encoding and decoding
 * read that one table, and the corpus test re-encodes every `tx` frame of every capture through it.
 *
 * A payload byte no field names must be `00` — it was in every captured frame — and is refused
 * otherwise. Ranges are the tool's stops (parameters.md); a value beyond one is an experiment,
 * refused on decode and thrown on encode.
 */

import { fail, ok, type Result } from "../result.ts";
import { COMMAND, FEEDBACK_LIFT_AFTER_MAX, READ_MAX_COUNT } from "./commands.ts";
import { FRAME_END, FRAME_LENGTH, FRAME_START, OFFSET, PAYLOAD_LENGTH, SENDER_TOOL, type Frame } from "./frame.ts";
import {
  AGC_CMP_TIME, COMP_ATTACK, COMP_KNEE, COMP_MAKEUP, COMP_RATIO, COMP_RELEASE, COMP_THRESHOLD, CROSSOVER_FREQUENCY,
  CROSSOVER_Q, DELAY_COARSE, DELAY_FINE_MAX, FEEDBACK_NOTCH_FIX_MAX, FEEDBACK_SENSITIVITY, GEQ_BAND_GAIN, INPUT_GAIN,
  LIMITER_AMP, LIMITER_ATTACK, LIMITER_RELEASE, NOISE_GATE_ATTACK, NOISE_GATE_RELEASE, NOISE_GATE_THRESHOLD,
  PEQ_FREQUENCY, PEQ_Q, SUB_HARMONICS_MIX, TONE_GENERATOR_FREQUENCY, TONE_GENERATOR_LEVEL,
  type AffineScaling, type TableScaling,
} from "./scaling.ts";

/** `at`: payload offsets, most significant byte first — the gain's two bytes are not adjacent. */
interface NumberField { readonly at: readonly number[]; readonly min: number; readonly max: number }
/** Four data bytes from payload offset 3. */
interface DataField { readonly data: true }
type Field = NumberField | DataField;

const num = (at: number | readonly number[], min: number, max: number): NumberField => ({ at: typeof at === "number" ? [at] : at, min, max });
const law = (at: number | readonly number[], scaling: AffineScaling): NumberField => num(at, scaling.rawMin, scaling.rawMax);
const row = (at: number, table: TableScaling): NumberField => num(at, 0, table.values.length - 1);
const flag = (at: number): NumberField => num(at, 0, 1);

const channel = num(0, 0, 7);
const input = num(0, 0, 1);
const output = num(0, 2, 7);
const address = num([0, 1], 0, 0xffff);
const data: DataField = { data: true };
const DATA_AT = 3;
/** Data bytes one `0x18` carries. */
export const WRITE_MAX_COUNT = 4;

export const LAYOUTS = {
  // session
  hello: { command: COMMAND.hello, fields: {} },
  disconnect: { command: COMMAND.disconnect, fields: {} },
  poll: { command: COMMAND.poll, fields: { base: num(0, 0, 4) } },
  read: { command: COMMAND.read, fields: { address, count: num(2, 1, READ_MAX_COUNT) } },
  digitalInputQuery: { command: COMMAND.digitalInputQuery, fields: { selector: num(0, 0, 3) } },
  // per-channel writes
  gain: { command: COMMAND.setGain, fields: { channel, raw: law([5, 7], INPUT_GAIN), inverted: flag(6) } },
  delay: { command: COMMAND.setDelay, fields: { channel, coarse: law([5, 6], DELAY_COARSE), fine: num(7, 0, DELAY_FINE_MAX) } },
  mute: { command: COMMAND.setMute, fields: { channel, on: flag(7) } },
  /** On an input the input source, on an output the matrix source. */
  source: { command: COMMAND.setSource, fields: { channel, source: num(7, 0, 3) } },
  /** The payload carries the whole mask, bit n = channel n; `channel` names the one that changed. */
  eqBypass: { command: COMMAND.setEqBypass, fields: { channel, mask: num(1, 0, 0xff) } },
  /** A GEQ band when type, frequency and Q are all `00`, otherwise a PEQ band. */
  eqBand: {
    command: COMMAND.setEqBand,
    fields: {
      channel, band: num(1, 0, 14), bypassed: flag(2), type: num(3, 0, 5), frequency: num([4, 5], 0, PEQ_FREQUENCY.rawMax),
      q: law(6, PEQ_Q), gain: law(7, GEQ_BAND_GAIN),
    },
  },
  eqMode: { command: COMMAND.setEqMode, fields: { channel: input, mode: flag(7) } },
  gate: {
    command: COMMAND.setNoiseGate,
    fields: { channel: input, bypassed: flag(4), threshold: law(5, NOISE_GATE_THRESHOLD), release: row(6, NOISE_GATE_RELEASE), attack: row(7, NOISE_GATE_ATTACK) },
  },
  /** `group` says which pair the two values are — see `AGC_GROUP`. */
  agc: { command: COMMAND.setAgc, fields: { channel: input, group: num(1, 0, 5), value1: row(6, AGC_CMP_TIME), value2: num(7, 0, 50) } },
  subFbkSelector: { command: COMMAND.setSubFbkSelector, fields: { channel: input, selector: flag(7) } },
  feedbackEliminator: {
    command: COMMAND.setFeedbackEliminator,
    fields: {
      channel: input, active: flag(3), notchFix: num(4, 0, FEEDBACK_NOTCH_FIX_MAX), type: num(5, 0, 3), liveLift: flag(6),
      liftAfter: num(7, 0, FEEDBACK_LIFT_AFTER_MAX),
    },
  },
  clearNotches: { command: COMMAND.clearFeedbackNotches, fields: { channel: input, scope: flag(1) } },
  subHarmonics: {
    command: COMMAND.setSubHarmonics,
    fields: { channel: input, group: flag(1), bypassed: flag(5), mix: law(6, SUB_HARMONICS_MIX), filter: flag(7) },
  },
  /** Cell 2's Q for the filter the next `crossover` names; carries no channel. */
  crossoverCellQ: { command: COMMAND.setCrossoverCellQ, fields: { q: law(0, CROSSOVER_Q) } },
  crossover: {
    command: COMMAND.setCrossover,
    fields: {
      channel: output, filter: flag(1), frequency1: law([2, 3], CROSSOVER_FREQUENCY), type: num(4, 0, 11), q1: law(5, CROSSOVER_Q),
      frequency2: law([6, 7], CROSSOVER_FREQUENCY),
    },
  },
  compressor: {
    command: COMMAND.setCompressor,
    fields: {
      channel: output, threshold: law(3, COMP_THRESHOLD), ratio: law(4, COMP_RATIO), knee: law(5, COMP_KNEE),
      release: law(6, COMP_RELEASE), attack: row(7, COMP_ATTACK),
    },
  },
  makeup: { command: COMMAND.setCompressorMakeup, fields: { channel: output, raw: law(7, COMP_MAKEUP) } },
  limiter: {
    command: COMMAND.setLimiter,
    fields: { channel: output, attack: law(5, LIMITER_ATTACK), release: law(6, LIMITER_RELEASE), amplitude: law(7, LIMITER_AMP) },
  },
  // device-global writes
  inputMode: { command: COMMAND.setInputMode, fields: { mode: flag(0) } },
  toneGenerator: { command: COMMAND.setToneGenerator, fields: { frequency: row(6, TONE_GENERATOR_FREQUENCY), level: law(7, TONE_GENERATOR_LEVEL) } },
  /** The channel byte is ignored by the device: the four values are global (parameters.md, `probable`). */
  sensitivity: {
    command: COMMAND.setFeedbackSensitivity,
    fields: {
      channel: input, speech: law(4, FEEDBACK_SENSITIVITY), lowMusic: law(5, FEEDBACK_SENSITIVITY),
      midMusic: law(6, FEEDBACK_SENSITIVITY), highMusic: law(7, FEEDBACK_SENSITIVITY),
    },
  },
  /** The four frames around an input source change; `step` is `01aa`…`01ad`, meaning `unknown`. */
  sourceBracket: { command: COMMAND.unknown20, fields: { constant2: num(0, 2, 2), step: num([2, 3], 0x01aa, 0x01ad), constant1: num(5, 1, 1) } },
  // memory and presets
  writeByte: { command: COMMAND.writeByte, fields: { address, value: num(4, 0, 0xff) } },
  writeMemory: { command: COMMAND.writeMemory, fields: { address, count: num(2, 1, WRITE_MAX_COUNT), data } },
  /** Sent once after a memory download, purpose `unknown`. */
  afterDownload: { command: COMMAND.unknown21, fields: {} },
  recall: { command: COMMAND.recallPreset, fields: { slot: num(0, 0, 49) } },
} as const satisfies Record<string, { command: number; fields: Record<string, Field> }>;

export type RequestKind = keyof typeof LAYOUTS;
type RequestOf<K extends RequestKind> = { readonly kind: K } & {
  readonly [P in keyof (typeof LAYOUTS)[K]["fields"]]: (typeof LAYOUTS)[K]["fields"][P] extends DataField ? Uint8Array : number;
};
/** One request of the tool, raw. */
export type Request = { [K in RequestKind]: RequestOf<K> }[RequestKind];

const KIND_BY_COMMAND = new Map<number, RequestKind>((Object.keys(LAYOUTS) as RequestKind[]).map((kind) => [LAYOUTS[kind].command, kind]));

const fieldsOf = (kind: RequestKind): [string, Field][] => Object.entries(LAYOUTS[kind].fields as Record<string, Field>);

/** Rules the field table cannot state: what depends on the channel's side or on another field. */
function crossCheck(request: Request): string | undefined {
  switch (request.kind) {
    case "eqBand": {
      const { channel: on, band, type, frequency, q, bypassed } = request;
      if (frequency === 0) {
        if (type !== 0 || q !== 0 || bypassed !== 0) return "a GEQ band carries no type, frequency, Q or bypass";
        return on < 2 ? undefined : "an output has no GEQ";
      }
      if (frequency < PEQ_FREQUENCY.rawMin) return `frequency ${frequency} is below ${PEQ_FREQUENCY.rawMin}`;
      return band < (on < 2 ? 7 : 4) ? undefined : `PEQ band ${band} does not exist on channel ${on}`;
    }
    case "source":
      return request.channel >= 2 && request.source > 2 ? `matrix source ${request.source} does not exist` : undefined;
    case "poll":
      return request.base === 0 || request.base === 4 ? undefined : `poll base ${request.base} was never sent`;
    default:
      return undefined;
  }
}

/** Decode the request a tool frame carries. */
export function decodeRequest(frame: Frame): Result<Request> {
  const kind = KIND_BY_COMMAND.get(frame.command);
  if (kind === undefined) return fail("unknown-command", `command 0x${frame.command.toString(16)} is not a tool request seen so far`, frame.bytes);
  const request: Record<string, unknown> = { kind };
  const free = new Set(Array.from({ length: PAYLOAD_LENGTH }, (_, at) => at));
  for (const [name, field] of fieldsOf(kind)) {
    if ("data" in field) {
      request[name] = frame.payload.slice(DATA_AT, DATA_AT + WRITE_MAX_COUNT);
      for (let at = 0; at < WRITE_MAX_COUNT; at += 1) free.delete(DATA_AT + at);
      continue;
    }
    const value = field.at.reduce((sum, at) => (sum << 8) | (frame.payload[at] ?? 0), 0);
    if (value < field.min || value > field.max) {
      return fail("field-out-of-range", `${kind}.${name} = ${value} is outside ${field.min}…${field.max}`, frame.bytes);
    }
    request[name] = value;
    for (const at of field.at) free.delete(at);
  }
  for (const at of free) {
    if (frame.payload[at] !== 0) return fail("field-out-of-range", `${kind}: payload byte ${at} is ${frame.payload[at]}, always 00 so far`, frame.bytes);
  }
  const typed = request as Request;
  const problem = crossCheck(typed);
  return problem === undefined ? ok(typed) : fail("field-out-of-range", `${kind}: ${problem}`, frame.bytes);
}

/** Encode a request as the tool would send it. Throws on a value the tool cannot reach. */
export function encodeRequest(request: Request): Uint8Array {
  const frame = new Uint8Array(FRAME_LENGTH);
  frame[OFFSET.start] = FRAME_START;
  frame[OFFSET.sender] = SENDER_TOOL;
  frame[OFFSET.command] = LAYOUTS[request.kind].command;
  frame[OFFSET.end] = FRAME_END;
  const values = request as unknown as Record<string, unknown>;
  for (const [name, field] of fieldsOf(request.kind)) {
    const value = values[name];
    if ("data" in field) {
      if (!(value instanceof Uint8Array) || value.length !== WRITE_MAX_COUNT) throw new RangeError(`${request.kind}.${name} must be ${WRITE_MAX_COUNT} bytes`);
      frame.set(value, OFFSET.payload + DATA_AT);
      continue;
    }
    if (typeof value !== "number" || !Number.isInteger(value) || value < field.min || value > field.max) {
      throw new RangeError(`${request.kind}.${name} = ${String(value)} is outside ${field.min}…${field.max}`);
    }
    field.at.forEach((at, index) => (frame[OFFSET.payload + at] = (value >> (8 * (field.at.length - 1 - index))) & 0xff));
  }
  const problem = crossCheck(request);
  if (problem !== undefined) throw new RangeError(`${request.kind}: ${problem}`);
  return frame;
}
