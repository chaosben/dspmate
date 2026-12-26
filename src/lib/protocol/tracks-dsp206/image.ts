/**
 * t.racks DSP 206 — the state image the tool reads at connect.
 *
 * Source: protocol/frames.md, "State image (`27` / `24`)" `[probable]` — one
 * connect capture (2026-09-28_03): the tool sends `27 k` for k = 0…18, the device answers each with
 * command `24`, data `k` followed by the block. Blocks 0…17 carry 50 bytes, block 18 carries 28.
 *
 * Only the *placement* is decided here: block k starts at image offset `k × 50`. What each offset
 * means is state.ts's business.
 */

import type { Frame } from "./frame.ts";

export const COMMAND_IMAGE_REQUEST = 0x27;
export const COMMAND_IMAGE_BLOCK = 0x24;
/** Bytes per full block; the last block is shorter. `probable` (one connect). */
export const BLOCK_STRIDE = 50;

export interface ImageBlock {
  readonly index: number;
  /** Image offset of the block's first byte. */
  readonly offset: number;
  readonly bytes: Uint8Array;
}

/** The block a `24` answer carries, or `undefined` for any other frame. */
export function imageBlockOf(frame: Frame): ImageBlock | undefined {
  if (frame.command !== COMMAND_IMAGE_BLOCK || frame.data.length < 1) return undefined;
  const index = frame.data[0] ?? 0;
  return { index, offset: index * BLOCK_STRIDE, bytes: frame.data.subarray(1) };
}
