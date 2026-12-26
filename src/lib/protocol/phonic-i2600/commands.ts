/**
 * PHONIC i2600 — commands and request encoders.
 *
 * Source: protocol/frames.md. **Twenty-nine** commands have ever been
 * observed: `0x00` hello, `0x01` set gain and polarity, `0x02` set delay, `0x04` set crossover,
 * `0x05` set EQ band, `0x06` set compressor makeup, `0x07` set limiter, `0x08` set source,
 * `0x09` set mute, `0x0f` disconnect, `0x13` poll, `0x15` set input mode, `0x17` read, `0x18` write
 * memory, `0x19` set
 * crossover cell 2 Q,
 * `0x1c` set compressor, `0x1d` set EQ bypass, `0x1e` set noise gate, `0x1f` set AGC, `0x20`
 * unknown, `0x21` unknown, `0x25` set EQ
 * mode, `0x26` set the feedback-eliminator / sub-harmonics selector, `0x2a` set tone generator,
 * `0x33` set feedback eliminator,
 * `0x35` clear feedback notches, `0x37` set feedback eliminator sensitivity, `0x38` set
 * sub-harmonics, `0x53` digital input query.
 *
 * **Only what was observed.** Only these twenty-nine commands may be encoded, and
 * only in the shapes the original tool produced. An encoder for a command nobody has seen is an
 * invented frame, the one thing that must never reach hardware.
 *
 * **`0x18` has no encoder here, deliberately.** It writes arbitrary bytes to an arbitrary address,
 * so an encoder for it could reach firmware and calibration data: the decoder needs to *read* the
 * tool's downloads, and nothing here needs to compose one.
 * The same holds for `0x20`, `0x21` and `0x53`, whose payloads nobody understands well enough to
 * vary, and where a "minimal variation" cannot be judged minimal.
 *
 * **Thirteen of the twenty-nine write more than one canonical parameter per frame** — `0x01` (gain
 * and polarity), `0x02` (two delay fields), `0x04` (two frequencies, a type and cell 1's Q), `0x05`
 * (a whole PEQ band), `0x07` (three limiter parameters), `0x1c` (five compressor parameters), `0x1d`
 * (the bypass state of *both* inputs), `0x1e` (four noise gate fields), `0x1f` (a pair of AGC fields
 * per group), `0x2a` (frequency and level), `0x33` (five eliminator fields), `0x37` (four
 * sensitivity presets) and `0x38` (mix,
 * bypass and filter). That is the rule here, not the exception, and it is why the driver works on whole blocks.
 *
 * **`0x18` is a fourteenth kind of misfit and the sharpest one**: it writes a 4-byte block, so one
 * frame can carry parts of several unrelated parameters or half of one. The Wizard's template load
 * writes all 144 blocks of the working area in one burst, which is the whole device in 576 bytes and
 * no parameter at all (2026-09-13_03).
 *
 * **`0x04` and `0x19` are one write split across two frames.** The tool sends `0x19` with cell 2's Q
 * and then `0x04` with everything else; `0x19` carries no channel of its own and takes it from the
 * `0x04` that follows. A binding for "cell 2 Q" is therefore not a field of a frame but a *frame of
 * a pair*, which is a fourth way this device breaks the one-parameter-one-location assumption
 * (2026-09-08_09, `_10`).
 *
 * **Two namings here were wrong before 2026-09-03 and are corrected rather than kept.** `0x01` was
 * `setOutputGain`; it turned out to carry the *input* gain too, with the same law, so it is
 * `setGain`. `0x05` was `setGeqBand`; the same command writes a PEQ band, and the GEQ form is the
 * degenerate case where the type, frequency and Q bytes are zero because a GEQ band has none. The
 * lesson is worth keeping: a name taken from the first capture that showed a command encodes a guess
 * about its scope.
 */

import { FRAME_END, FRAME_LENGTH, FRAME_START, OFFSET, PAYLOAD_LENGTH, SENDER_TOOL } from "./frame.ts";
import {
  COMP_ATTACK,
  COMP_KNEE,
  COMP_MAKEUP,
  COMP_RATIO,
  COMP_RELEASE,
  COMP_THRESHOLD,
  CROSSOVER_FREQUENCY,
  CROSSOVER_Q,
  DELAY_COARSE,
  DELAY_FINE_MAX,
  FEEDBACK_NOTCH_FIX_MAX,
  FEEDBACK_SENSITIVITY,
  GEQ_BAND_GAIN,
  INPUT_GAIN,
  LIMITER_AMP,
  LIMITER_ATTACK,
  LIMITER_RELEASE,
  NOISE_GATE_THRESHOLD,
  OUTPUT_GAIN,
  PEQ_BAND_GAIN,
  PEQ_FREQUENCY,
  PEQ_Q,
  SUB_HARMONICS_MIX,
  delayToRaw,
  physicalToRaw,
  tableValueToRaw,
} from "./scaling.ts";

export const COMMAND = {
  hello: 0x00,
  setGain: 0x01,
  setDelay: 0x02,
  setCrossover: 0x04,
  setEqBand: 0x05,
  setCompressorMakeup: 0x06,
  setLimiter: 0x07,
  /**
   * Source selector. **What the value means follows the channel kind**: on an input it is the input
   * source (Analog / Digital AES/EBU / Pink Noise / Tone Generator), on an output the matrix source
   * (InA / InB / InA+InB). It was `setOutputSource` until 2026-09-13, the fourth name on this device
   * taken from the first capture that showed a command and wrong about its scope.
   */
  setSource: 0x08,
  setMute: 0x09,
  disconnect: 0x0f,
  /**
   * One byte to one memory address: address 16-bit BE at payload 0-1, the value at payload 4. The tool
   * sends it from `Copy IN` for the EQ block the source input does not have selected, one frame per
   * byte of that block (2026-09-27_66, _71, _74).
   */
  writeByte: 0x11,
  poll: 0x13,
  /**
   * Input mode, device-global, no channel byte. Sending `1` makes the **device** copy input A's
   * parameters onto input B, irreversibly — see transaction.ts.
   */
  setInputMode: 0x15,
  read: 0x17,
  /** The mirror of `0x17`: address, count, data. The only write on this device that carries one. */
  writeMemory: 0x18,
  /** Cell 2's Q of a crossover filter. Always immediately before the `0x04` it belongs to. */
  setCrossoverCellQ: 0x19,
  /** Recall a preset: payload 0 = slot index, 0-based. The device loads the slot into the working image. */
  recallPreset: 0x1b,
  setCompressor: 0x1c,
  setEqBypass: 0x1d,
  setNoiseGate: 0x1e,
  setAgc: 0x1f,
  /**
   * A four-frame bracket around an input-side `0x08`: two before it, two after, carrying
   * `0x01aa`…`0x01ad` and nothing that ever moves across 24 frames in six captures. Named for its
   * command byte on purpose — what it is *for* is unknown, and an output-side `0x08` has none.
   */
  unknown20: 0x20,
  /**
   * One frame after the last `0x18` of a bulk download, all-zero payload, nine occurrences from two
   * different causes. "Commit" is the obvious reading and is not in the name.
   */
  unknown21: 0x21,
  setEqMode: 0x25,
  setSubFbkSelector: 0x26,
  /** Tone generator frequency index and level, both in one frame. */
  setToneGenerator: 0x2a,
  /** The eliminator's five settable fields, the active flag among them. Not a boolean — see below. */
  setFeedbackEliminator: 0x33,
  /** `Clear Live` and `Clear All`, distinguished by an operand at payload offset 1. */
  clearFeedbackNotches: 0x35,
  setFeedbackSensitivity: 0x37,
  setSubHarmonics: 0x38,
  /**
   * A query the tool runs while the input source is `Digital AES/EBU`, and once more in the moment it
   * refuses to switch to it. Payload offset 0 is a **selector** — `0x03` in the repeating poll,
   * `0x00` in that one check — and the device answers each differently. The name says **when** it
   * runs, which is `verified`; what its three answer bytes mean is `unknown`.
   */
  digitalInputQuery: 0x53,
} as const;

export type CommandName = keyof typeof COMMAND;

const NAME_BY_CODE = new Map<number, CommandName>(
  (Object.entries(COMMAND) as [CommandName, number][]).map(([name, code]) => [code, name]),
);

/** `undefined` for any byte outside the twenty-eight observed commands — never guessed at. */
export function commandName(command: number): CommandName | undefined {
  return NAME_BY_CODE.get(command);
}

/** Counts observed in a connect: 8 (6×), 4 (145×), 1 (51×). The payload cannot hold more than 8. */
export const READ_MAX_COUNT = PAYLOAD_LENGTH;
export const ADDRESS_MAX = 0xffff;

/** The only two selectors ever sent. `0x08` is untested, and this device has eight metered channels. */
export const POLL_SELECTORS = [0x00, 0x04] as const;
export type PollSelector = (typeof POLL_SELECTORS)[number];

/**
 * Channel indices of the meter numbering: `0` = input 1, `1` = input 2, `2`…`7` = outputs 1…6.
 *
 * `verified`: `0x05` addressed inputs 1 and 2, `0x01` output 1, `0x09` output 3, and the `0x13` poll
 * selector uses the same indices as its base channel. Every one matched the channel the operator
 * actually touched.
 */
export const CHANNEL_MIN = 0;
export const CHANNEL_MAX = 7;
export const CHANNEL_INPUT_A = 0;
export const CHANNEL_INPUT_B = 1;
export const CHANNEL_OUTPUT_BASE = 2;

/** 15 GEQ bands per input, index 0 = band 1 = 25 Hz. Band 2 was confirmed as 40 Hz by the tool's label. */
export const GEQ_BAND_COUNT = 15;

/** PEQ band counts: 7 on an input strip, 4 on an output strip (manual; the records have room for both). */
export const PEQ_BAND_COUNT_INPUT = 7;
export const PEQ_BAND_COUNT_OUTPUT = 4;

/**
 * `Sel EQ` — which member of the input's EQ alternative group is active.
 *
 * `verified` for both values from one write and one image diff: switching input A to `PEQ 7 Bands`
 * sent `0x25` with `01` and moved `0x0052` from `00` to `01` (2026-09-03_18, _30). The 15 GEQ bytes
 * at `0x0054`…`0x0062` did **not** move — which is the first byte-level confirmation that an
 * inactive alternative-group member keeps its values.
 */
export const EQ_MODE = { geq15: 0x00, peq7: 0x01 } as const;
export type EqMode = (typeof EQ_MODE)[keyof typeof EQ_MODE];

/**
 * `Output[x] Source` — the routing matrix, one-hot per destination.
 *
 * The one-hot exclusivity is a **protocol** fact, not just a UI convention: moving output 3 from
 * `InA` to `InB` is two checkbox changes in the tool and exactly one value on the wire
 * (2026-09-03_16).
 *
 * `01` is `verified` by write and image diff; `00` and `02` are read from the connect image, where
 * they sit under outputs the operator confirmed as `InA` and `InA+InB` (2026-09-03_15).
 */
export const OUTPUT_SOURCE = { inputA: 0x00, inputB: 0x01, sumAB: 0x02 } as const;
export type OutputSource = (typeof OUTPUT_SOURCE)[keyof typeof OUTPUT_SOURCE];

/** Payload byte holding the value of the single-value setters (`0x08`, `0x09`, `0x25`). */
const VALUE_BYTE = PAYLOAD_LENGTH - 1;

function assertRawByte(value: number, what: string): void {
  if (!Number.isInteger(value) || value < 0 || value > 0xff) {
    throw new RangeError(`${what} must be a byte, got ${value}`);
  }
}

function assertChannel(channel: number): void {
  if (!Number.isInteger(channel) || channel < CHANNEL_MIN || channel > CHANNEL_MAX) {
    throw new RangeError(`channel must be an integer in ${CHANNEL_MIN}…${CHANNEL_MAX}, got ${channel}`);
  }
}

/**
 * Builds a tool → device frame: `f0 12 00 <command> <8 payload bytes> f7`.
 *
 * Byte 2 is `0x00` because it is `0x00` in all 5300 captured frames — carried, not understood.
 */
function encodeRequest(command: number, payload: Uint8Array): Uint8Array {
  if (payload.length > PAYLOAD_LENGTH) {
    throw new RangeError(`the payload holds ${PAYLOAD_LENGTH} bytes, got ${payload.length}`);
  }
  const frame = new Uint8Array(FRAME_LENGTH);
  frame[OFFSET.start] = FRAME_START;
  frame[OFFSET.sender] = SENDER_TOOL;
  frame[OFFSET.command] = command;
  frame.set(payload, OFFSET.payload);
  frame[OFFSET.end] = FRAME_END;
  return frame;
}

/**
 * `0x00` — hello. `f0 12 00 00 00 00 00 00 00 00 00 00 f7`
 * (2026-09-01_01_inital_connect.log, line 9). The tool sends it twice at the start of a session.
 */
export function encodeHello(): Uint8Array {
  return encodeRequest(COMMAND.hello, new Uint8Array(PAYLOAD_LENGTH));
}

/**
 * `0x17` — read `count` bytes at `address`. `f0 12 00 17 00 34 04 00 00 00 00 00 f7` reads 4 bytes
 * at `0x0034` (2026-09-01_01_inital_connect.log, line 17).
 *
 * Address is big-endian. That reading is `probable`, not `verified`: it is an inference from the
 * addresses forming clean arithmetic progressions, never shown as cause and effect.
 */
/** `0x1b` — recall preset slot `index` (0 = the tool's slot 01). Payload 1-7 `0x00` as observed. */
export function encodeRecallPreset(index: number): Uint8Array {
  if (!Number.isInteger(index) || index < 0 || index >= 50) {
    throw new RangeError(`a preset index is 0…49, got ${index}`);
  }
  const payload = new Uint8Array(PAYLOAD_LENGTH);
  payload[0] = index;
  return encodeRequest(COMMAND.recallPreset, payload);
}

/** `0x11` — one byte to one address. Payload offsets 2, 3 and 5-7 are `0x00` in every observed frame. */
export function encodeWriteByte(address: number, value: number): Uint8Array {
  if (!Number.isInteger(address) || address < 0 || address > ADDRESS_MAX) {
    throw new RangeError(`address must be an integer in 0…0x${ADDRESS_MAX.toString(16)}, got ${address}`);
  }
  if (!Number.isInteger(value) || value < 0 || value > 0xff) {
    throw new RangeError(`a data byte is 0…0xff, got ${value}`);
  }
  const payload = new Uint8Array(PAYLOAD_LENGTH);
  payload[0] = (address >> 8) & 0xff;
  payload[1] = address & 0xff;
  payload[4] = value;
  return encodeRequest(COMMAND.writeByte, payload);
}

export function encodeRead(address: number, count: number): Uint8Array {
  if (!Number.isInteger(address) || address < 0 || address > ADDRESS_MAX) {
    throw new RangeError(`address must be an integer in 0…0x${ADDRESS_MAX.toString(16)}, got ${address}`);
  }
  if (!Number.isInteger(count) || count < 1 || count > READ_MAX_COUNT) {
    throw new RangeError(`a read takes 1…${READ_MAX_COUNT} bytes, got ${count}`);
  }
  const payload = new Uint8Array(PAYLOAD_LENGTH);
  payload[0] = (address >> 8) & 0xff;
  payload[1] = address & 0xff;
  payload[2] = count;
  return encodeRequest(COMMAND.read, payload);
}

/**
 * `0x13` — status poll. The selector is the **base channel index** of the four levels the answer
 * carries: `0x00` → channels 0…3, `0x04` → channels 4…7.
 */
export function encodePoll(base: PollSelector): Uint8Array {
  const payload = new Uint8Array(PAYLOAD_LENGTH);
  payload[0] = base;
  return encodeRequest(COMMAND.poll, payload);
}

/**
 * `0x09` — set mute. `f0 12 00 09 04 00 00 00 00 00 00 01 f7` mutes channel 4 = output 3
 * (2026-09-02_04_routing_changed.log, line 573).
 *
 * A **set, not a toggle**: two frames differing only in the value byte produced two different
 * states, and repeating a frame repeated its state.
 *
 * Every channel `0x00`…`0x07` has been written. The six payload bytes between channel and value are
 * `0x00` in every captured frame and their purpose is unknown; they are sent as zero because that is
 * what was observed.
 */
export function encodeSetMute(channel: number, muted: boolean): Uint8Array {
  assertChannel(channel);
  const payload = new Uint8Array(PAYLOAD_LENGTH);
  payload[0] = channel;
  payload[PAYLOAD_LENGTH - 1] = muted ? 1 : 0;
  return encodeRequest(COMMAND.setMute, payload);
}

/**
 * `0x05` — set one EQ band. One command serves the GEQ and the PEQ; the payload is the same.
 *
 * ```
 * f0 12 00 05 00 00 00 01 07 d0 07 18 f7    input A, band 1, HiSHF Q, 2000 Hz, Q 1.0, 0.0 dB
 *             ch bd  ? ty fh fl  q  g       (2026-09-03_19, line 1219)
 * f0 12 00 05 00 01 00 00 00 00 00 1e f7    input A, GEQ band 2, +3.0 dB
 *                                           (2026-09-03_08, line 1634)
 * ```
 *
 * Payload byte 0 is the channel, byte 1 the **0-based band index**, byte 7 the gain — in both
 * forms. That split is not an inference: band 1 writes `00` at both positions, and only band 2 on
 * the same input told them apart.
 *
 * **Bytes 3…6 are the PEQ's type, frequency (16-bit big-endian) and Q.** In a GEQ write they are
 * zero, because a GEQ band has no type, no adjustable frequency and no adjustable Q. So the "five
 * mysterious zero bytes" of the GEQ frame were never mysterious — they are the fields a GEQ band
 * does not have. Byte 2 stays `0x00` in every observed frame and is genuinely unexplained.
 *
 * The layout is `verified` twice over: the connect burst read bytes 3…7 back at input record
 * `+0x23`…`+0x27` in exactly that order (2026-09-03_30), so the frame writes the memory group
 * verbatim.
 *
 * **The band is the unit of writing, not the parameter.** Changing only the frequency still sends
 * the type, the Q and the gain. A caller that does not know the band's other three values cannot
 * form this frame — see open.md, "What a binding must be able to express"; this is one of the facts
 * the sketched per-parameter binding cannot carry.
 *
 * It is an absolute set, not an increment: one action moving a band 23 counts sent one frame.
 */
export function encodeSetGeqBand(channel: number, band: number, dB: number): Uint8Array {
  assertChannel(channel);
  if (!Number.isInteger(band) || band < 0 || band >= GEQ_BAND_COUNT) {
    throw new RangeError(`band must be an integer in 0…${GEQ_BAND_COUNT - 1}, got ${band}`);
  }
  const payload = new Uint8Array(PAYLOAD_LENGTH);
  payload[0] = channel;
  payload[1] = band;
  payload[VALUE_BYTE] = physicalToRaw(GEQ_BAND_GAIN, dB);
  return encodeRequest(COMMAND.setEqBand, payload);
}

/** The values a PEQ band carries. All of them travel in every write — see `encodeSetPeqBand`. */
export interface PeqBandValues {
  /**
   * Filter type, raw — `0x00`…`0x05`, named in frames.md from the tool's list (2026-09-08_12, _13).
   * Kept raw because an input band offers only the first three, so the legal subset is per strip.
   */
  readonly type: number;
  readonly frequencyHz: number;
  readonly q: number;
  readonly dB: number;
  /**
   * `Bypass Filter`, payload offset 2: `1` = bypassed. Observed on output bands only
   * (2026-09-26_19, _20, _23); every input frame carries `0`, and no input band bypass was ever sent.
   */
  readonly bypassed: boolean;
}

/**
 * `0x05` in its PEQ form — set one PEQ band's bypass, type, frequency, Q and gain together.
 *
 * ```
 * f0 12 00 05 02 01 01 00 03 e8 07 17 f7    output 1, band 2, bypassed, peak eq, 1000 Hz, Q 1.0, -0.5 dB
 *             ch bd by ty fh fl  q  g       (2026-09-26_19, line 820)
 * ```
 *
 * On an output every band and every field is observed, both ends of each range included
 * (2026-09-26_02…_23). On an input: band 1 of input A with type `0x01` (2026-09-03_19…_25), and the
 * **band bypass** on bands 2 and 5 of input A, with the same layout as on an output (2026-09-27_08,
 * line 260; `_09`, line 178). Other input bands and types are untested.
 */
export function encodeSetPeqBand(channel: number, band: number, values: PeqBandValues): Uint8Array {
  assertChannel(channel);
  const bandCount = channel < CHANNEL_OUTPUT_BASE ? PEQ_BAND_COUNT_INPUT : PEQ_BAND_COUNT_OUTPUT;
  if (!Number.isInteger(band) || band < 0 || band >= bandCount) {
    throw new RangeError(`band must be an integer in 0…${bandCount - 1}, got ${band}`);
  }
  if (!Number.isInteger(values.type) || values.type < 0 || values.type > 0xff) {
    throw new RangeError(`filter type must be a byte, got ${values.type}`);
  }
  const frequency = physicalToRaw(PEQ_FREQUENCY, values.frequencyHz);
  const payload = new Uint8Array(PAYLOAD_LENGTH);
  payload[0] = channel;
  payload[1] = band;
  payload[2] = values.bypassed ? 1 : 0;
  payload[3] = values.type;
  payload[4] = (frequency >> 8) & 0xff;
  payload[5] = frequency & 0xff;
  payload[6] = physicalToRaw(PEQ_Q, values.q);
  payload[VALUE_BYTE] = physicalToRaw(PEQ_BAND_GAIN, values.dB);
  return encodeRequest(COMMAND.setEqBand, payload);
}

/**
 * `0x01` — set a channel's gain, input or output. `f0 12 00 01 03 00 00 00 00 00 00 96 f7` sets
 * output 2 to `−25.0 dB` (2026-09-03_29, line 1586).
 *
 * The value is **16-bit big-endian split across payload bytes 5 and 7**, with byte 6 sitting between
 * the halves and `0x00` in all six captured frames. Four points across the output's full range make
 * that unambiguous; two would not have — with only the −6 dB and +15 dB frames, "84 with a flag"
 * fits just as well as "a 16-bit value".
 *
 * **The same command carries the input gain**, with the same law (2026-09-03_17). Only the range
 * differs, and a range is a constraint, not a second law — so the scaling is picked by channel here
 * and nowhere else.
 *
 * Whether byte 6 is a third value byte or padding is untested and cannot be tested from this
 * parameter: raw tops out at 550. It is written as zero, which is what was observed.
 */
export function encodeSetGain(channel: number, dB: number, polarity: Polarity = POLARITY.normal): Uint8Array {
  assertChannel(channel);
  const raw = physicalToRaw(channel < CHANNEL_OUTPUT_BASE ? INPUT_GAIN : OUTPUT_GAIN, dB);
  const payload = new Uint8Array(PAYLOAD_LENGTH);
  payload[0] = channel;
  payload[5] = (raw >> 8) & 0xff;
  payload[6] = polarity;
  payload[VALUE_BYTE] = raw & 0xff;
  return encodeRequest(COMMAND.setGain, payload);
}

/**
 * `0x02` — set a channel's delay. `f0 12 00 02 00 00 00 00 00 02 56 30 f7` sets input A to the
 * tool's maximum, `598 ms + 48` (2026-09-03_28, line 1166).
 *
 * **Two fields, two units:** payload bytes 5–6 are a 16-bit big-endian **millisecond** count and
 * byte 7 is a **fine** count of about 20.8 µs each. That is the answer to a question the profile
 * rules had left open (`40-profiles.md`, open question 5): one canonical parameter really does map
 * to more than one wire field here, so a binding of the shape "address + width" cannot express it.
 *
 * The split is also how the memory stores it — input record `+0x03`/`+0x04` coarse, `+0x05` fine.
 *
 * Input B since 2026-09-25: channel `0x01`, same layout, read back at 0x00ac (`2026-09-25_16`, `_21`).
 *
 * Outputs since 2026-09-25: channels `0x02`…`0x07`, same layout, read back at output record
 * `+0x05`…`+0x07` (`2026-09-25_40`…`_47`, read in `_48`).
 */
export function encodeSetDelay(channel: number, ms: number): Uint8Array {
  assertChannel(channel);
  const { coarse, fine } = delayToRaw(ms);
  if (coarse > DELAY_COARSE.rawMax || fine > DELAY_FINE_MAX) {
    throw new RangeError(`${ms} ms exceeds the device maximum`);
  }
  const payload = new Uint8Array(PAYLOAD_LENGTH);
  payload[0] = channel;
  payload[5] = (coarse >> 8) & 0xff;
  payload[6] = coarse & 0xff;
  payload[VALUE_BYTE] = fine;
  return encodeRequest(COMMAND.setDelay, payload);
}

/**
 * `0x08` — set an output's matrix source. `f0 12 00 08 04 00 00 00 00 00 00 01 f7` routes output 3
 * from input B (2026-09-03_16, line 1215).
 *
 * The channel byte uses the same numbering as every other command, so `04` is output 3. The value
 * is one-hot per destination, which the wire shows directly: the operator's single action was two
 * checkbox changes in the tool and one value here.
 *
 * **Untested:** only output 3, only the value `01`.
 */
export function encodeSetOutputSource(channel: number, source: OutputSource): Uint8Array {
  assertChannel(channel);
  if (channel < CHANNEL_OUTPUT_BASE) {
    throw new RangeError(`only outputs have a matrix source, got channel ${channel}`);
  }
  const payload = new Uint8Array(PAYLOAD_LENGTH);
  payload[0] = channel;
  payload[VALUE_BYTE] = source;
  return encodeRequest(COMMAND.setSource, payload);
}

/**
 * `0x25` — set an input's `Sel EQ`. `f0 12 00 25 00 00 00 00 00 00 00 01 f7` switches input A to
 * `PEQ 7 Bands` (2026-09-03_18, line 1210).
 *
 * Both directions observed since 2026-09-25, on input B: `01` then `00` = `GEQ 15 Bands`, channel `0x01`
 * (`2026-09-25_13` line 932, `_14` line 612) — until then the `00` direction was inferred from the image.
 */
export function encodeSetEqMode(channel: number, mode: EqMode): Uint8Array {
  assertChannel(channel);
  if (channel >= CHANNEL_OUTPUT_BASE) {
    throw new RangeError(`only inputs have a Sel EQ, got channel ${channel}`);
  }
  const payload = new Uint8Array(PAYLOAD_LENGTH);
  payload[0] = channel;
  payload[VALUE_BYTE] = mode;
  return encodeRequest(COMMAND.setEqMode, payload);
}

/**
 * `0x0f` — disconnect. `f0 12 00 0f 00 00 00 00 00 00 00 00 f7`, echoed back verbatim.
 *
 * Sent as the tool ends a session, between the last poll and the next session's `hello`. Four
 * byte-identical occurrences in six captures. It is an **application-level** disconnect: the
 * operator used the tool's own disconnect control and never restarted the executable.
 *
 * Nothing observed says the device needs it — the link survives and the next `hello` is answered
 * either way — so it is what a clean shutdown should send, not something to depend on.
 */
export function encodeDisconnect(): Uint8Array {
  return encodeRequest(COMMAND.disconnect, new Uint8Array(PAYLOAD_LENGTH));
}

/* ------------------------------------------------------------------------------------------------
 * Dynamics, crossover and EQ bypass — commands first observed on 2026-09-06.
 * ---------------------------------------------------------------------------------------------- */

/**
 * Polarity, payload byte 6 of `0x01`.
 *
 * This byte was an `unknown` row until 2026-09-06 (hypothesis H12: padding, or a third value byte).
 * Both readings are refuted: setting output 1 to `Invert` sent the gain unchanged at raw 400 with
 * byte 6 = `01`, and the closing connect read it back at output record `+0x08` (2026-09-06_03, _32).
 *
 * The tool brackets the change with a mute/unmute pair 50 ms either side. That is click suppression
 * by the tool — no other write in the session is bracketed — and no part of the protocol.
 */
export const POLARITY = { normal: 0x00, invert: 0x01 } as const;
export type Polarity = (typeof POLARITY)[keyof typeof POLARITY];

/** The five compressor parameters. All five travel in every `0x1c` — none can be written alone. */
export interface CompressorValues {
  /** dBu. */
  readonly thresholdDbu: number;
  /** `n` in `n:1`. */
  readonly ratio: number;
  /** Per cent, `0` = hard. */
  readonly kneePercent: number;
  /** Seconds. */
  readonly releaseS: number;
  /** Milliseconds — a table value, not a free number. */
  readonly attackMs: number;
}

/**
 * `0x1c` — set the compressor of one channel. **Five canonical parameters in one frame.**
 *
 * ```
 * f0 12 00 1c 02 00 00 96 07 64 00 1d f7    output 1
 *             ch  ?  ? th rt kn rl at       (2026-09-06_16)
 * ```
 *
 * Payload bytes 1 and 2 were `0x00` in all fourteen frames of the session and are unexplained; they
 * are sent as zero because that is what was observed.
 *
 * **Untested:** only channel `0x02` (output 1). The compressor of an input has never been
 * written — the manual puts the RMS compressor on the output path only.
 */
export function encodeSetCompressor(channel: number, values: CompressorValues): Uint8Array {
  assertChannel(channel);
  const payload = new Uint8Array(PAYLOAD_LENGTH);
  payload[0] = channel;
  payload[3] = physicalToRaw(COMP_THRESHOLD, values.thresholdDbu);
  payload[4] = physicalToRaw(COMP_RATIO, values.ratio);
  payload[5] = physicalToRaw(COMP_KNEE, values.kneePercent);
  payload[6] = physicalToRaw(COMP_RELEASE, values.releaseS);
  payload[VALUE_BYTE] = tableValueToRaw(COMP_ATTACK, values.attackMs);
  return encodeRequest(COMMAND.setCompressor, payload);
}

/**
 * `0x06` — set the compressor makeup gain of one channel.
 *
 * ```
 * f0 12 00 06 02 00 00 00 00 00 00 1e f7    output 1, +15.0 dB   (2026-09-06_22)
 * ```
 *
 * The only single-value member of the dynamics group, and the only parameter in this file the manual
 * does not document at all — see `COMP_MAKEUP`.
 */
export function encodeSetCompressorMakeup(channel: number, dB: number): Uint8Array {
  assertChannel(channel);
  const payload = new Uint8Array(PAYLOAD_LENGTH);
  payload[0] = channel;
  payload[VALUE_BYTE] = physicalToRaw(COMP_MAKEUP, dB);
  return encodeRequest(COMMAND.setCompressorMakeup, payload);
}

/** The three limiter parameters. All three travel in every `0x07`. */
export interface LimiterValues {
  readonly attackMs: number;
  readonly releaseS: number;
  /** dB. The manual calls it `Amp.`; it is the limiter's threshold. */
  readonly amplitudeDb: number;
}

/**
 * `0x07` — set the limiter of one channel. Three parameters, one frame.
 *
 * ```
 * f0 12 00 07 02 00 00 00 00 31 63 00 f7    output 1
 *             ch  ?  ?  ?  ? at rl am       (2026-09-06_21)
 * ```
 *
 * Payload bytes 1…4 were `0x00` in every observed frame. The limiter has **no fourth parameter**
 * hiding there as far as the tool is concerned: the manual's limiter menu lists exactly these three.
 *
 * **Untested:** only channel `0x02`.
 */
export function encodeSetLimiter(channel: number, values: LimiterValues): Uint8Array {
  assertChannel(channel);
  const payload = new Uint8Array(PAYLOAD_LENGTH);
  payload[0] = channel;
  payload[5] = physicalToRaw(LIMITER_ATTACK, values.attackMs);
  payload[6] = physicalToRaw(LIMITER_RELEASE, values.releaseS);
  payload[VALUE_BYTE] = physicalToRaw(LIMITER_AMP, values.amplitudeDb);
  return encodeRequest(COMMAND.setLimiter, payload);
}

/**
 * Crossover filter types, `verified` for `0x01`…`0x0b` by walking the tool's list and reading every
 * label (2026-09-06_25). `0x00` = `Bypass` is `probable`: it is the baseline value and the one entry
 * that was never written.
 *
 * **The names here are the tool's, which are not the manual's.** The software names filters by
 * slope (`Buttw -12`), the manual by order (`Buttw_2nd`). Same twelve entries, same order, two
 * spellings — both belong in a profile, canonical value plus manufacturer label.
 */
export const CROSSOVER_TYPE = {
  bypass: 0x00,
  butterworth6: 0x01,
  butterworth12: 0x02,
  linkwitzRiley12: 0x03,
  bessel12: 0x04,
  butterworth18: 0x05,
  butterworth24: 0x06,
  linkwitzRiley24: 0x07,
  bessel24: 0x08,
  custom12: 0x09,
  custom18: 0x0a,
  custom24: 0x0b,
} as const;
export type CrossoverType = (typeof CROSSOVER_TYPE)[keyof typeof CROSSOVER_TYPE];

/** Which of a channel's two crossover filters a `0x04` addresses — payload byte 1. */
export const CROSSOVER_FILTER = { highPass: 0x00, lowPass: 0x01 } as const;
export type CrossoverFilter = (typeof CROSSOVER_FILTER)[keyof typeof CROSSOVER_FILTER];

/** The fields a `0x04` frame carries. Which of them *mean* anything depends on `type`. */
export interface CrossoverValues {
  readonly filter: CrossoverFilter;
  readonly type: CrossoverType;
  /** Cell 1, and for a standard filter the cutting frequency itself — one field, two roles. */
  readonly frequency1Hz: number;
  /** Cell 1's Q. `Q = 0.05·(raw + 1)` — see CROSSOVER_Q. */
  readonly q1: number;
  /** Cell 2. Kept by the device and hidden by the tool when the type is not a custom one. */
  readonly frequency2Hz: number;
}

/**
 * `0x04` — set one crossover filter of one channel.
 *
 * ```
 * f0 12 00 04 02 00 03 e8 02 07 00 14 f7    output 1, HPF, Buttw -12, 1000 Hz, Q 0.40, cell 2 at 20 Hz
 * f0 12 00 04 02 01 4e 20 02 07 4e 20 f7    output 1, LPF, Buttw -12, 20 kHz
 *             ch fl f1 f1 ty q1 f2 f2       (2026-09-06_27, 2026-09-08_06)
 * ```
 *
 * **Payload byte 1 is the HPF/LPF selector.** It held `0x00` in all thirteen frames captured before
 * 2026-09-08 and was documented as unknown; writing output 1's *low*-pass filter produced the same
 * frame with `0x01` there (2026-09-08_06). Both filters use one command, and the output record's two
 * identically shaped 7-byte blocks are the two of them.
 *
 * That closes the byte and opens nothing: **the frame now has no free payload byte at all**, which
 * is why cell 2's Q cannot be in it. It is in the `0x19` that precedes every `0x04` — see
 * `encodeSetCrossoverCellQ`.
 *
 * **Untested:** outputs 1 and 3 only, and the LPF only at `Buttw -12`.
 */
export function encodeSetCrossover(channel: number, values: CrossoverValues): Uint8Array {
  assertChannel(channel);
  const f1 = physicalToRaw(CROSSOVER_FREQUENCY, values.frequency1Hz);
  const f2 = physicalToRaw(CROSSOVER_FREQUENCY, values.frequency2Hz);
  const payload = new Uint8Array(PAYLOAD_LENGTH);
  payload[0] = channel;
  payload[1] = values.filter;
  payload[2] = (f1 >> 8) & 0xff;
  payload[3] = f1 & 0xff;
  payload[4] = values.type;
  payload[5] = physicalToRaw(CROSSOVER_Q, values.q1);
  payload[6] = (f2 >> 8) & 0xff;
  payload[VALUE_BYTE] = f2 & 0xff;
  return encodeRequest(COMMAND.setCrossover, payload);
}

/**
 * `0x19` — set cell 2's Q of the crossover filter the *next* `0x04` addresses.
 *
 * ```
 * f0 12 00 19 3a 00 00 00 00 00 00 00 f7    Q 2.95    (2026-09-08_09)
 * ```
 *
 * This command was `unknown` for two sessions and read as a preamble: thirteen occurrences, every
 * one immediately before a `0x04`, payload always `07 00 00 00 00 00 00 00`. The `07` in the byte
 * other commands use for the channel invited a channel reading, and that reading was refuted twice
 * on 2026-09-08 — writing a crossover on output 3 left the `07` alone (`_07`), and dragging cell 2's
 * Q walked it from `08` to `3a` across 51 frames while the `0x04` beside it did not move a single
 * byte (`_09`). The `07` was never a channel. It was `Q 0.40`, the value every filter in the device
 * happened to hold.
 *
 * **The frame carries no channel and no filter selector.** It is meaningful only as the first half
 * of a pair; the `0x04` that follows says which channel and which filter it applied to.
 */
export function encodeSetCrossoverCellQ(q: number): Uint8Array {
  const payload = new Uint8Array(PAYLOAD_LENGTH);
  payload[0] = physicalToRaw(CROSSOVER_Q, q);
  return encodeRequest(COMMAND.setCrossoverCellQ, payload);
}

/**
 * `0x1d` — set `EQ Byp` / `EQ Bypass`, as a **bitmask over all eight channels**, bit = channel
 * number (bit 0 = input A … bit 7 = output 6).
 *
 * ```
 * f0 12 00 1d 00 01 00 00 00 00 00 00 f7    A on,  B off   (2026-09-06_28)
 * f0 12 00 1d 00 00 00 00 00 00 00 00 f7    A off, B off   (2026-09-06_29)
 * f0 12 00 1d 01 02 00 00 00 00 00 00 f7    A off, B on    (2026-09-08_03)
 * f0 12 00 1d 00 03 00 00 00 00 00 00 f7    A on,  B on    (2026-09-08_04)
 * f0 12 00 1d 02 04 00 00 00 00 00 00 f7    out 1 on                (2026-09-27_02, line 412)
 * f0 12 00 1d 04 14 00 00 00 00 00 00 f7    out 3 on, out 1 still on (2026-09-27_03, line 410)
 * f0 12 00 1d 02 10 00 00 00 00 00 00 f7    out 1 off, out 3 still on (2026-09-27_04, line 412)
 * ```
 *
 * **The mask spans the outputs too (H17, 2026-09-27).** The per-output `EQ Bypass` checkbox of the
 * output PEQ panel sends the same command with the output's channel byte, and the mask carries the
 * other channels' state: switching output 3 on while output 1 was on sent `14`, which a mask local
 * to the channel (`04` or `10`) cannot produce. Bits 2 and 4 are observed; bits 3, 5…7 follow the
 * channel numbering and are `probable`.
 *
 * **Payload byte 1 is a mask, not a boolean**, and byte 0 only names the channel that changed. Two
 * frames could not tell the two apart; the third and fourth can. Switching input B on while A was
 * off sent `02`, not `01` — which a per-channel boolean cannot produce — and switching A on while B
 * stayed on sent `03`, which `value << channel` cannot produce. Both competing readings are refuted
 * by one capture each.
 *
 * **The consequence for a profile is the same one the mute already forced, in the other direction.**
 * The mute's *read* side is a bit of a shared byte; here the *write* side is. No channel's EQ can be
 * bypassed without knowing the other seven channels' state, so the caller has to hold all eight.
 *
 * The channel byte is redundant on the wire and is sent anyway; both values `0x00` and `0x01` have
 * been observed there.
 */
export function encodeSetEqBypass(channel: number, mask: number): Uint8Array {
  assertChannel(channel);
  if (!Number.isInteger(mask) || mask < 0 || mask > 0xff) {
    throw new RangeError(`EQ bypass mask must be a byte (bit n = channel n), got ${mask}`);
  }
  const payload = new Uint8Array(PAYLOAD_LENGTH);
  payload[0] = channel;
  payload[1] = mask;
  return encodeRequest(COMMAND.setEqBypass, payload);
}

/** The four fields a `0x1e` frame carries. All four travel together. */
export interface NoiseGateValues {
  readonly bypassed: boolean;
  /** dBu, `−80 … 0` — see NOISE_GATE_THRESHOLD. */
  readonly thresholdDbu: number;
  /** Raw. The ladder's rows are unknown, so there is no physical value to convert — see scaling.ts. */
  readonly releaseRaw: number;
  /** Raw, same reason. */
  readonly attackRaw: number;
}

/**
 * `0x1e` — set the noise gate of one input.
 *
 * ```
 * f0 12 00 1e 00 00 00 00 00 00 00 00 f7    input A, active, −80 dBu     (2026-09-08_14)
 * f0 12 00 1e 00 00 00 00 01 50 0c 1c f7    bypassed, 0 dBu, rel 12, att 28
 *             ch          by th re at
 * ```
 *
 * The bypass took its own capture to find: switching it produced a frame byte-identical to
 * "threshold −80" as long as the threshold *was* −80, so the flag was invisible until the bypass was
 * toggled with the threshold at the other end of its scale (2026-09-08_15).
 *
 * **Untested:** only input A. The manual says the gate is reachable from the front panel
 * as a bypass only, "the full editing … is available from Pc Sw Remote Control" [Manual line 366].
 */
export function encodeSetNoiseGate(channel: number, values: NoiseGateValues): Uint8Array {
  assertChannel(channel);
  assertRawByte(values.releaseRaw, "noise gate release");
  assertRawByte(values.attackRaw, "noise gate attack");
  const payload = new Uint8Array(PAYLOAD_LENGTH);
  payload[0] = channel;
  payload[4] = values.bypassed ? 1 : 0;
  payload[5] = physicalToRaw(NOISE_GATE_THRESHOLD, values.thresholdDbu);
  payload[6] = values.releaseRaw;
  payload[VALUE_BYTE] = values.attackRaw;
  return encodeRequest(COMMAND.setNoiseGate, payload);
}

/**
 * Which pair of AGC fields a `0x1f` frame carries — payload byte 1.
 *
 * The grouping is the device's, not ours, and it is the expander/compressor split the manual
 * describes: group 1 is the expansion pair, group 2 the compression pair, and the remaining three
 * carry one field each in the second value byte.
 */
export const AGC_GROUP = {
  bypass: 0x00,
  expansion: 0x01,
  compression: 0x02,
  hold: 0x03,
  expansionRatio: 0x04,
  compressionRatio: 0x05,
} as const;
export type AgcGroup = (typeof AGC_GROUP)[keyof typeof AGC_GROUP];

/**
 * `0x1f` — set one AGC group of one input.
 *
 * ```
 * f0 12 00 1f 00 01 00 00 00 00 34 32 f7    input A, expansion:   time raw 52, thr raw 50
 * f0 12 00 1f 00 02 00 00 00 00 34 1e f7    input A, compression: time raw 52, thr raw 30
 * f0 12 00 1f 00 03 00 00 00 00 00 31 f7    input A, hold threshold raw 49
 * f0 12 00 1f 00 00 00 00 00 00 00 01 f7    input A, bypassed
 *             ch gr             v1 v2       (2026-09-08_16, _17)
 * ```
 *
 * Seven controls plus a bypass across six groups. Only the second value byte is used by groups
 * `0x00`, `0x03`, `0x04` and `0x05`; the first stays `0x00` in every frame of those groups.
 *
 * **The values are raw**: the times index the 53-row tables `AGC_EXP_TIME` / `AGC_CMP_TIME`, the
 * thresholds and ratios their own scalings (scaling.ts).
 *
 * Input B since 2026-09-25: group 2 with channel `0x01` (`2026-09-25_17` line 1121, read back at
 * 0x00b4 in `_21`). The other groups on B are untested.
 */
export function encodeSetAgc(channel: number, group: AgcGroup, value1Raw: number, value2Raw: number): Uint8Array {
  assertChannel(channel);
  assertRawByte(value1Raw, "AGC value 1");
  assertRawByte(value2Raw, "AGC value 2");
  const payload = new Uint8Array(PAYLOAD_LENGTH);
  payload[0] = channel;
  payload[1] = group;
  payload[6] = value1Raw;
  payload[VALUE_BYTE] = value2Raw;
  return encodeRequest(COMMAND.setAgc, payload);
}

/**
 * `0x26` — which member of the feedback-eliminator / sub-harmonics alternative group is selected.
 *
 * ```
 * f0 12 00 26 00 00 00 00 00 00 00 00 f7    input A → Feedback Eliminator   (2026-09-08_19, _22)
 * f0 12 00 26 00 00 00 00 00 00 00 01 f7    input A → Subharmonics          (2026-09-08_21)
 * ```
 *
 * The pair the manual describes as either-or, on the wire. Its read side is input
 * record `+0x13` — the byte that had outlived three readings and was documented as having no
 * candidate left (2026-09-08_23).
 */
export const SUB_FBK_SELECTOR = { feedbackEliminator: 0x00, subHarmonics: 0x01 } as const;
export type SubFbkSelector = (typeof SUB_FBK_SELECTOR)[keyof typeof SUB_FBK_SELECTOR];

export function encodeSetSubFbkSelector(channel: number, selector: SubFbkSelector): Uint8Array {
  assertChannel(channel);
  const payload = new Uint8Array(PAYLOAD_LENGTH);
  payload[0] = channel;
  payload[VALUE_BYTE] = selector;
  return encodeRequest(COMMAND.setSubFbkSelector, payload);
}

/** The four `Fbk Type` presets, in the order the tool's dropdown lists them (2026-09-08_41). */
export const FEEDBACK_TYPE = {
  speech: 0x00,
  lowMusic: 0x01,
  midMusic: 0x02,
  highMusic: 0x03,
} as const;
export type FeedbackType = (typeof FEEDBACK_TYPE)[keyof typeof FEEDBACK_TYPE];

/** Highest `Lift After` index the dropdown offers: 15 entries, `60 min` last (2026-09-08_42). */
export const FEEDBACK_LIFT_AFTER_MAX = 14;

/** The five fields a `0x33` frame carries. All five travel together. */
export interface FeedbackEliminatorValues {
  /** Whether the automatic notch hunt is running. */
  readonly active: boolean;
  /** `FIX Notch Filter`, `0…6` — how many of the seven notches the hunt may fix. */
  readonly notchFix: number;
  readonly type: FeedbackType;
  /** `Enable Live Lift`. */
  readonly liveLift: boolean;
  /** `Lift After` as its dropdown index, `0…14` — see FEEDBACK_LIFT_AFTER for the seconds. */
  readonly liftAfterIndex: number;
}

/**
 * `0x33` — set the feedback eliminator of one input.
 *
 * ```
 * f0 12 00 33 00 00 00 01 01 00 00 00 f7    hunt started, FIX Notch 1     (2026-09-08_19)
 * f0 12 00 33 00 00 00 00 06 00 00 00 f7    FIX Notch 6                   (2026-09-08_40)
 * f0 12 00 33 00 00 00 00 06 03 01 0e f7    High Music, live lift, 60 min (2026-09-08_43)
 *             ch       ac nf ty ll la
 * ```
 *
 * **This command was called `setFeedbackEliminatorActive` and encoded a boolean.** It carries five
 * canonical parameters, which ties `0x1c` as the widest composite on the device. The mistake was in
 * the name: two frames had been captured, both of them moving only the active flag, and the constant
 * `0x01` at payload byte 4 was documented as an unknown that was explicitly "not claimed to be a
 * second flag". It was `FIX Notch Filter`, sitting at its restored value of `1`
 * (2026-09-08_40).
 *
 * The old encoder wrote `payload[4] = 1` as a literal, which was right only by accident and for one
 * value. `open.md`'s rule — *name a command after what it does, not after the first capture that
 * showed it* — cost `0x01` and `0x05` their first names and has now cost `0x33` its own.
 *
 * Starting the hunt makes the tool read `+0x4c`…`+0x61` of both input records back one byte at a
 * time, which is what confirmed H3 from the tool's own access pattern rather than from a diff.
 * Selecting the eliminator (`0x26`) does not (2026-09-08_39), nor does opening its dialogs (`_45`).
 *
 * **Untested beyond this:** only input A has ever been addressed, and the hunt has only ever been started with no
 * signal present, so no notch was ever placed.
 */
export function encodeSetFeedbackEliminator(channel: number, values: FeedbackEliminatorValues): Uint8Array {
  assertChannel(channel);
  if (!Number.isInteger(values.notchFix) || values.notchFix < 0 || values.notchFix > FEEDBACK_NOTCH_FIX_MAX) {
    throw new RangeError(`FIX Notch Filter must be an integer in 0…${FEEDBACK_NOTCH_FIX_MAX}, got ${values.notchFix}`);
  }
  if (
    !Number.isInteger(values.liftAfterIndex) ||
    values.liftAfterIndex < 0 ||
    values.liftAfterIndex > FEEDBACK_LIFT_AFTER_MAX
  ) {
    throw new RangeError(
      `Lift After index must be an integer in 0…${FEEDBACK_LIFT_AFTER_MAX}, got ${values.liftAfterIndex}`,
    );
  }
  const payload = new Uint8Array(PAYLOAD_LENGTH);
  payload[0] = channel;
  payload[3] = values.active ? 1 : 0;
  payload[4] = values.notchFix;
  payload[5] = values.type;
  payload[6] = values.liveLift ? 1 : 0;
  payload[VALUE_BYTE] = values.liftAfterIndex;
  return encodeRequest(COMMAND.setFeedbackEliminator, payload);
}

/** What a `0x35` clears. The operand held `0x00` in the live-only frame, which is why it was missed. */
export const FEEDBACK_CLEAR_SCOPE = { live: 0x00, liveAndFixed: 0x01 } as const;
export type FeedbackClearScope = (typeof FEEDBACK_CLEAR_SCOPE)[keyof typeof FEEDBACK_CLEAR_SCOPE];

/**
 * `0x35` — clear the feedback eliminator's notches on one input.
 *
 * ```
 * f0 12 00 35 00 00 00 00 00 00 00 00 f7    Clear Live   (2026-09-08_50)
 * f0 12 00 35 00 01 00 00 00 00 00 00 f7    Clear All    (2026-09-08_51)
 *             ch sc
 * ```
 *
 * One command with an operand, not two commands. `Clear Live` was captured first and its payload is
 * entirely zero, from which it was predicted that `Clear All` would need a command byte of its own —
 * `open.md`'s rule **"a `00` in a payload proves nothing about which field it is"**, ignored one
 * command after it was written down.
 *
 * The only *operation* on this device besides hello and disconnect: the frame carries no value, only
 * a channel and a scope. Both clears were captured with every notch slot already at `03 e8 00`, so
 * no stored byte moved and the effect on the notch values themselves is unobserved
 * (2026-09-08_52 confirms nothing changed).
 */
export function encodeClearFeedbackNotches(channel: number, scope: FeedbackClearScope): Uint8Array {
  assertChannel(channel);
  const payload = new Uint8Array(PAYLOAD_LENGTH);
  payload[0] = channel;
  payload[1] = scope;
  return encodeRequest(COMMAND.clearFeedbackNotches, payload);
}

/**
 * `0x37` — set the feedback eliminator's four sensitivity presets.
 *
 * ```
 * f0 12 00 37 00 00 00 00 00 08 07 06 f7    1, 9, 8, 7   (2026-09-08_47)
 * f0 12 00 37 00 00 00 00 00 02 04 09 f7    1, 3, 5, 10  (2026-09-08_48)
 * f0 12 00 37 00 00 00 00 06 02 04 09 f7    7, 3, 5, 10  (2026-09-08_49)
 *             ch          sp lo md hi
 * ```
 *
 * The `Sensitivity Type` dialog behind the tool's `EditType` button. It **commits on `OK`**: changing
 * a dropdown sends nothing (2026-09-08_46), so all four values travel in one frame and none can be
 * written alone. `Cancel` is honest.
 *
 * Values are `raw = displayed − 1` — see FEEDBACK_SENSITIVITY. The four presets are read back at
 * `0x0034`…`0x0037`, a four-byte block **outside both input records**, which is the third read
 * address on this device that the topology does not predict.
 *
 * **Open (2026-09-08_52):** the frame carries a channel, the read address is not per channel. Either
 * the presets are device-global and offset 0 is ignored, or input B has its own set in one of the
 * never-read gaps. A sensitivity commit on input B followed by a reconnect settles it.
 */
export interface FeedbackSensitivityValues {
  /** Displayed `1…10`, one per `Fbk Type` preset. */
  readonly speech: number;
  readonly lowMusic: number;
  readonly midMusic: number;
  readonly highMusic: number;
}

export function encodeSetFeedbackSensitivity(channel: number, values: FeedbackSensitivityValues): Uint8Array {
  assertChannel(channel);
  const payload = new Uint8Array(PAYLOAD_LENGTH);
  payload[0] = channel;
  payload[4] = physicalToRaw(FEEDBACK_SENSITIVITY, values.speech);
  payload[5] = physicalToRaw(FEEDBACK_SENSITIVITY, values.lowMusic);
  payload[6] = physicalToRaw(FEEDBACK_SENSITIVITY, values.midMusic);
  payload[VALUE_BYTE] = physicalToRaw(FEEDBACK_SENSITIVITY, values.highMusic);
  return encodeRequest(COMMAND.setFeedbackSensitivity, payload);
}

/** Which group of sub-harmonics fields the user touched — `0x38` payload byte 1. */
export const SUB_HARMONICS_SUBPARAM = { mixOrBypass: 0x00, filter: 0x01 } as const;
export type SubHarmonicsSubparam = (typeof SUB_HARMONICS_SUBPARAM)[keyof typeof SUB_HARMONICS_SUBPARAM];

/** The two band-pass positions the generator offers [Manual p. 17]. */
export const SUB_HARMONICS_FILTER = { hz24to36: 0x00, hz36to56: 0x01 } as const;
export type SubHarmonicsFilter = (typeof SUB_HARMONICS_FILTER)[keyof typeof SUB_HARMONICS_FILTER];

/** The three fields a `0x38` frame carries, plus the id saying which group was touched. */
export interface SubHarmonicsValues {
  readonly subparam: SubHarmonicsSubparam;
  readonly bypassed: boolean;
  /** Percent, `0…100` — see SUB_HARMONICS_MIX. */
  readonly mixPercent: number;
  readonly filter: SubHarmonicsFilter;
}

/**
 * `0x38` — set the sub-harmonic generator of one input.
 *
 * ```
 * f0 12 00 38 00 00 00 00 00 01 00 00 f7    bypassed, mix 0, 24-36    (2026-09-08_34)
 * f0 12 00 38 00 00 00 00 00 00 64 00 f7    active, mix 100           (2026-09-08_35)
 * f0 12 00 38 00 01 00 00 00 00 64 01 f7    filter → 36-56            (2026-09-08_36)
 * f0 12 00 38 00 00 00 00 00 00 2f 01 f7    mix 47, filter retained   (2026-09-08_37)
 *             ch sp          by mx fl
 * ```
 *
 * **The only command on this device that carries an index alongside its values.** Payload byte 1
 * says which group the user touched — `0x00` for mix or bypass, `0x01` for the filter — while all
 * three values ride in every frame regardless. Whether the device needs the index or merely receives
 * it cannot be told from passive capture.
 *
 * Read back at input record `+0x62`…`+0x64`, in the same order as payload bytes 5, 6, 7
 * (2026-09-08_38).
 *
 * **The bypass is a per-channel field, unlike `EQ Byp`**, which is a bitmask over both inputs
 * (`0x1d` → `0x0278`). Two bypasses in one input strip with two wire shapes: nothing about a
 * device's other bypasses predicts the next one's.
 *
 * Input B since 2026-09-25: the mix with channel `0x01` (`2026-09-25_19`, `_20`, read back at 0x010b in
 * `_21`).
 */
export function encodeSetSubHarmonics(channel: number, values: SubHarmonicsValues): Uint8Array {
  assertChannel(channel);
  const payload = new Uint8Array(PAYLOAD_LENGTH);
  payload[0] = channel;
  payload[1] = values.subparam;
  payload[5] = values.bypassed ? 1 : 0;
  payload[6] = physicalToRaw(SUB_HARMONICS_MIX, values.mixPercent);
  payload[VALUE_BYTE] = values.filter;
  return encodeRequest(COMMAND.setSubHarmonics, payload);
}
