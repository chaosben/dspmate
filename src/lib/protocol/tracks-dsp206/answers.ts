/**
 * t.racks DSP 206 — the device's answers, read together with the request they answer.
 *
 * Source: protocol/frames.md, "Command table" and the answer sections. An
 * answer repeats its request's command, with three exceptions: the image read `27` is answered by
 * `24`, every write by `01` (presumably an acknowledgement), and the store name `26` by `01` carrying
 * one byte — presumably the current preset — and the name echoed. `04` (reboot) and `11` (disconnect) are not answered. The meaning of
 * `10`'s one-byte answer (`19` in every connect) is unknown, so it is carried raw.
 */

import { fail, ok, type Result } from "../result.ts";
import { formatHex } from "../hex.ts";
import type { Frame } from "./frame.ts";
import { IMAGE_BLOCKS, LAYOUTS, USER_SLOTS, type Request, type RequestKind } from "./commands.ts";
import { BLOCK_STRIDE } from "./image.ts";
import { readPollAnswer, type PollAnswer } from "./poll.ts";

export const ACK = 0x01;
/** The last image block carries 28 bytes, every other one 50 — 928 in all. */
export const LAST_BLOCK_LENGTH = 28;

export type Answer =
  | { readonly kind: "ack" }
  /** `slot`: the current preset before the store, presumably (`00` after `F00`, `13` after U19; `probable`). */
  | { readonly kind: "storeNameEcho"; readonly slot: number; readonly name: Uint8Array }
  | { readonly kind: "connect"; readonly value: number }
  | { readonly kind: "identity"; readonly text: string }
  /** The `2c` answer: the PTS settings and counter, and the unit lock (frames.md, "`2c` answer"). */
  | {
      readonly kind: "lockState";
      readonly locked: boolean;
      readonly pts: { readonly enabled: boolean; readonly time: number; readonly now: number };
    }
  | { readonly kind: "storeFlags"; readonly stored: readonly boolean[] }
  | { readonly kind: "currentPreset"; readonly slot: number }
  | { readonly kind: "presetName"; readonly slot: number; readonly name: Uint8Array }
  | { readonly kind: "imageBlock"; readonly block: number; readonly bytes: Uint8Array }
  | { readonly kind: "slotBlock"; readonly block: number; readonly bytes: Uint8Array }
  /**
   * The `19` record. `pts.now` is the stored power-on count: the power-on that reaches `Time` shows in `2c` but is
   * not stored (frames.md, "`19` record").
   */
  | {
      readonly kind: "record";
      readonly record: Uint8Array;
      readonly password: Uint8Array;
      readonly pts: { readonly password: Uint8Array; readonly now: number; readonly time: number; readonly enabled: boolean };
    }
  | { readonly kind: "unlock"; readonly accepted: boolean }
  | { readonly kind: "slotWrite"; readonly block: number }
  | { readonly kind: "poll"; readonly poll: PollAnswer };

/** Requests the device does not answer at all. */
export const UNANSWERED: ReadonlySet<RequestKind> = new Set(["reboot", "disconnect"]);

/** Requests answered with a bare `01`. */
const ACKED: ReadonlySet<RequestKind> = new Set<RequestKind>([
  "endConnect", "gain", "mute", "polarity", "delay", "routing", "crosspoint", "highPass", "lowPass", "peqBand",
  "eqBypass", "geqBand", "geqBypass", "channelName", "gate", "compressor", "limiter", "linkMask", "copy",
  "delayUnit", "testTone", "recall", "store", "slotSelect", "downloadStart", "recordWrite", "lock", "ptsSetup",
]);

function length(frame: Frame, expected: number, what: string): Result<true> {
  return frame.data.length === expected
    ? ok(true)
    : fail("data-length", `${what} carries ${expected} data byte(s), got ${frame.data.length}`, frame.bytes);
}

function block(frame: Frame, kind: "imageBlock" | "slotBlock"): Result<Answer> {
  const index = frame.data[0] ?? 0;
  if (frame.data.length < 1 || index >= IMAGE_BLOCKS) {
    return fail("field-out-of-range", `${kind} index ${index} beyond ${IMAGE_BLOCKS - 1}`, frame.bytes);
  }
  const expected = index === IMAGE_BLOCKS - 1 ? LAST_BLOCK_LENGTH : BLOCK_STRIDE;
  const checked = length(frame, expected + 1, `${kind} ${index}`);
  return checked.ok ? ok({ kind, block: index, bytes: frame.data.slice(1) }) : checked;
}

/** Read the device's answer to `request`. */
export function decodeAnswer(request: Request, frame: Frame): Result<Answer> {
  const unexpected = (): Result<Answer> =>
    fail(
      "answer-unexpected",
      `${request.kind} is not answered by command ${frame.command.toString(16).padStart(2, "0")}: ${formatHex(frame.bytes)}`,
      frame.bytes,
    );
  if (UNANSWERED.has(request.kind)) return unexpected();
  if (ACKED.has(request.kind)) {
    if (frame.command !== ACK) return unexpected();
    const checked = length(frame, 0, "the acknowledgement");
    return checked.ok ? ok({ kind: "ack" }) : checked;
  }
  switch (request.kind) {
    case "storeName": {
      if (frame.command !== ACK) return unexpected();
      const checked = length(frame, 15, "the store-name echo");
      if (!checked.ok) return checked;
      const slot = frame.data[0] ?? 0;
      if (slot > USER_SLOTS) return fail("field-out-of-range", `store-name echo slot ${slot} beyond ${USER_SLOTS}`, frame.bytes);
      return ok({ kind: "storeNameEcho", slot, name: frame.data.slice(1) });
    }
    case "imageBlock":
      return frame.command === 0x24 ? block(frame, "imageBlock") : unexpected();
    case "slotBlock":
      return frame.command === 0x28 ? block(frame, "slotBlock") : unexpected();
    default:
      break;
  }
  // Every other answer repeats its request's command.
  if (frame.command !== LAYOUTS[request.kind].command) return unexpected();
  switch (request.kind) {
    case "poll": {
      const poll = readPollAnswer(frame);
      const checked = length(frame, 38, "the poll answer");
      if (!checked.ok) return checked;
      return poll === undefined ? unexpected() : ok({ kind: "poll", poll });
    }
    case "connect": {
      const checked = length(frame, 1, "the connect answer");
      return checked.ok ? ok({ kind: "connect", value: frame.data[0] ?? 0 }) : checked;
    }
    case "identify":
      return ok({ kind: "identity", text: String.fromCharCode(...frame.data) });
    case "lockState": {
      const checked = length(frame, 6, "the lock-state answer");
      if (!checked.ok) return checked;
      const [enabled = 0, timeHigh = 0, timeLow = 0, nowHigh = 0, nowLow = 0, state = 0] = frame.data;
      if (state > 1) return fail("field-out-of-range", `lock byte ${state} is neither 00 nor 01`, frame.bytes);
      if (enabled > 1) return fail("field-out-of-range", `PTS byte ${enabled} is neither 00 nor 01`, frame.bytes);
      // `Time` and `Now` are big-endian, as `2e` sends the time
      const pts = { enabled: enabled === 1, time: (timeHigh << 8) | timeLow, now: (nowHigh << 8) | nowLow };
      return ok({ kind: "lockState", locked: state === 1, pts });
    }
    case "storeFlags": {
      const checked = length(frame, USER_SLOTS, "the store flags");
      if (!checked.ok) return checked;
      const stored: boolean[] = [];
      for (const value of frame.data) {
        if (value !== 0x00 && value !== 0xff) return fail("field-out-of-range", `store flag ${value} is neither 00 nor ff`, frame.bytes);
        stored.push(value === 0xff);
      }
      return ok({ kind: "storeFlags", stored });
    }
    case "currentPreset": {
      const checked = length(frame, 1, "the current preset");
      return checked.ok ? ok({ kind: "currentPreset", slot: frame.data[0] ?? 0 }) : checked;
    }
    case "presetName": {
      const checked = length(frame, 15, "a preset name");
      if (!checked.ok) return checked;
      return frame.data[0] === request.slot ? ok({ kind: "presetName", slot: request.slot, name: frame.data.slice(1) }) : unexpected();
    }
    case "recordRead": {
      const checked = length(frame, 18, "the device record");
      if (!checked.ok) return checked;
      // Bytes 13…16 are the unlock password `2f` sets; 3…11 the PTS fields, big-endian (frames.md, "`19` record").
      const d = frame.data;
      const word = (at: number): number => ((d[at] ?? 0) << 8) | (d[at + 1] ?? 0);
      const pts = { password: d.slice(3, 7), now: word(7), time: word(9), enabled: d[11] === 1 };
      return ok({ kind: "record", record: d.slice(), password: d.slice(13, 17), pts });
    }
    case "unlock": {
      const checked = length(frame, 2, "the unlock answer");
      if (!checked.ok) return checked;
      const result = frame.data[1] ?? 0;
      // the answer repeats the request's lock selector
      if (frame.data[0] !== request.selector || result > 1) return unexpected();
      return ok({ kind: "unlock", accepted: result === 1 });
    }
    case "slotWrite": {
      const checked = length(frame, 1, "the slot-write answer");
      if (!checked.ok) return checked;
      return frame.data[0] === request.block ? ok({ kind: "slotWrite", block: request.block }) : unexpected();
    }
    default:
      return unexpected();
  }
}
