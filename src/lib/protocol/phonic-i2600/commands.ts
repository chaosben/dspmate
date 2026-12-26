/**
 * PHONIC i2600 — the commands and the values their fields take.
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
 * **Only what was observed.** The requests themselves are laid out in `requests.ts`, and only in the shapes the original
 * tool produced. An encoder for a command nobody has seen is an invented frame, the one thing that must never reach hardware.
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
 */

import { PAYLOAD_LENGTH } from "./frame.ts";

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

/** The only two selectors ever sent. `0x08` is untested, and this device has eight metered channels. */
export const POLL_SELECTORS = [0x00, 0x04] as const;

/**
 * Channel indices of the meter numbering: `0` = input 1, `1` = input 2, `2`…`7` = outputs 1…6.
 *
 * `verified`: `0x05` addressed inputs 1 and 2, `0x01` output 1, `0x09` output 3, and the `0x13` poll
 * selector uses the same indices as its base channel. Every one matched the channel the operator
 * actually touched.
 */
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

/** Which of a channel's two crossover filters a `0x04` addresses — payload byte 1. */
export const CROSSOVER_FILTER = { highPass: 0x00, lowPass: 0x01 } as const;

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

/** The four `Fbk Type` presets, in the order the tool's dropdown lists them (2026-09-08_41). */
export const FEEDBACK_TYPE = {
  speech: 0x00,
  lowMusic: 0x01,
  midMusic: 0x02,
  highMusic: 0x03,
} as const;

/** Highest `Lift After` index the dropdown offers: 15 entries, `60 min` last (2026-09-08_42). */
export const FEEDBACK_LIFT_AFTER_MAX = 14;

/** What a `0x35` clears. The operand held `0x00` in the live-only frame, which is why it was missed. */
export const FEEDBACK_CLEAR_SCOPE = { live: 0x00, liveAndFixed: 0x01 } as const;

/** Which group of sub-harmonics fields the user touched — `0x38` payload byte 1. */
export const SUB_HARMONICS_SUBPARAM = { mixOrBypass: 0x00, filter: 0x01 } as const;

/** The two band-pass positions the generator offers [Manual p. 17]. */
export const SUB_HARMONICS_FILTER = { hz24to36: 0x00, hz36to56: 0x01 } as const;
