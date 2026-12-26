/**
 * t.racks DSP 206 — the `40` poll answer read as meters and limit flags.
 *
 * Source: protocol/frames.md, "`40` — poll answer", and parameters.md,
 * "Meters" / "Limiter". It works on decoded frames, never on raw report bytes, and every offset below
 * is the absolute frame offset the documents state, held in one place (open.md, *Recording rules*:
 * one shared helper). Moved here from `analyze/` on 2026-10-01 with the parameter layer.
 *
 *   level_dB = 20·log10(float32(word << 16)) + A
 *
 * `A` belongs to the measurement rig and is not applied: the values printed are
 * the law without it.
 */

import type { Frame } from "./frame.ts";

export const POLL_ANSWER = 0x40;

/** Absolute frame offsets of each channel's meter unit (LE16 word, then one unknown byte). */
export const METER_OFFSET = {
  InA: 6,
  InB: 9,
  Out1: 18,
  Out2: 21,
  Out3: 24,
  Out4: 27,
  Out5: 30,
  Out6: 33,
} as const;

export type MeterChannel = keyof typeof METER_OFFSET;
export const METER_CHANNELS = Object.keys(METER_OFFSET) as MeterChannel[];

/** Absolute frame offset of the limit flags: bit n = Out(n+1) while its limiter acts. */
export const LIMIT_FLAGS_OFFSET = 43;

/** Meter word that reads as digital silence (an unrouted output). */
export const SILENCE_WORD = 0x05ad;

export interface PollAnswer {
  /** LE16 meter word per channel, as on the wire. */
  readonly words: Readonly<Record<MeterChannel, number>>;
  /** Frame byte 43. */
  readonly limitFlags: number;
}

function frameByte(frame: Frame, offset: number): number {
  const value = frame.bytes[offset];
  if (value === undefined) throw new RangeError(`frame has no byte at offset ${offset}`);
  return value;
}

/** Read a decoded `40` answer; `undefined` for any other frame or one too short to hold byte 43. */
export function readPollAnswer(frame: Frame): PollAnswer | undefined {
  if (frame.command !== POLL_ANSWER || frame.bytes.length <= LIMIT_FLAGS_OFFSET) return undefined;
  const words = {} as Record<MeterChannel, number>;
  for (const channel of METER_CHANNELS) {
    const offset = METER_OFFSET[channel];
    words[channel] = frameByte(frame, offset) | (frameByte(frame, offset + 1) << 8);
  }
  return { words, limitFlags: frameByte(frame, LIMIT_FLAGS_OFFSET) };
}

/** `20·log10` of the float32 whose upper 16 bits are `word`, without the rig constant A. */
export function meterDb(word: number): number {
  const view = new DataView(new ArrayBuffer(4));
  view.setUint32(0, (word & 0xffff) << 16 >>> 0);
  const level = view.getFloat32(0);
  return level > 0 ? 20 * Math.log10(level) : Number.NEGATIVE_INFINITY;
}

/** Outputs whose limit bit is set, by name. */
export function limitingOutputs(flags: number): string[] {
  const outputs: string[] = [];
  for (let bit = 0; bit < 8; bit += 1) if ((flags & (1 << bit)) !== 0) outputs.push(`Out${bit + 1}`);
  return outputs;
}
