/** PHONIC i2600 — the device driver: the wire, the conversations, the state and its canonical side. */

import type { CanonicalState } from "../../catalogue/index.ts";
import { editOf, restoreOf, viewOf } from "../block-table.ts";
import type { DeviceDriver, Dialogue, Loaded, OpenOptions, Opened, PresetEntry } from "../driver.ts";
import { fail, ok, type Result } from "../result.ts";
import { applyRequest } from "./apply.ts";
import { BLOCKS } from "./blocks.ts";
import { FrameReader, SENDER_TOOL, decodeFrame, type Frame } from "./frame.ts";
import { isSecret, passwordFits, readLock } from "./lock.ts";
import { PRESET_SLOT_BASE, PRESET_SLOT_COUNT, PRESET_SLOT_STRIDE } from "./memory-map.ts";
import { OPERATIONS, effectsOfChange, effectsOfOperation, operation, plan } from "./plan.ts";
import { encodeRequest, type Request } from "./requests.ts";
import { IMAGE_BASE, IMAGE_LENGTH, SENSITIVITY_BASE, decodeImage, type DeviceState } from "./state.ts";
import { decodeTransaction } from "./transaction.ts";

export type Answer =
  /** The device repeats a write verbatim. */
  | { readonly kind: "ack" }
  | { readonly kind: "hello"; readonly value: number }
  | { readonly kind: "data"; readonly bytes: Uint8Array }
  | { readonly kind: "meters"; readonly base: number; readonly words: readonly number[]; readonly acting: readonly boolean[]; readonly clipping: readonly boolean[] };

/** Last byte of a slot; `ff` = the slot is empty. */
const SLOT_PROBE = 0x23f;
const SLOT_NAME = 0x220;
/** The tool reads the working block four bytes at a time. */
const BLOCK_READ = 4;

function answer(request: Request, frame: Frame): Result<Answer> {
  const reply = answerOf(request, frame);
  return reply.ok || !isSecret(request) ? reply : fail(reply.error.code, "the answer about the password makes no sense");
}

function answerOf(request: Request, frame: Frame): Result<Answer> {
  if (request.kind !== "hello" && request.kind !== "read" && request.kind !== "poll") {
    const sent = encodeRequest(request);
    return frame.bytes.every((byte, n) => byte === sent[n]) ? ok({ kind: "ack" }) : fail("answer-unexpected", `${request.kind} was not repeated by the device`, frame.bytes);
  }
  const sent = decodeFrame(encodeRequest(request));
  if (!sent.ok) return sent;
  const transaction = decodeTransaction(sent.value, frame);
  if (!transaction.ok) return transaction;
  switch (transaction.value.kind) {
    case "hello": return ok({ kind: "hello", value: transaction.value.answer });
    case "read": return ok({ kind: "data", bytes: transaction.value.data.slice() });
    case "poll": {
      const { base, levels, acting, clipping } = transaction.value;
      return ok({ kind: "meters", base, words: levels.map((level) => level.raw), acting, clipping });
    }
    default: return fail("answer-unexpected", `${request.kind} answered as ${transaction.value.kind}`, frame.bytes);
  }
}

type Talk<T> = Generator<Request, T, Answer>;

function* read(address: number, length: number, step: number): Talk<Uint8Array> {
  const bytes = new Uint8Array(length);
  for (let offset = 0; offset < length; offset += step) {
    const reply = yield { kind: "read", address: address + offset, count: Math.min(step, length - offset) };
    if (reply.kind !== "data") throw new Error(`a read was answered with ${reply.kind}`);
    bytes.set(reply.bytes, offset);
  }
  return bytes;
}

const ascii = (bytes: Uint8Array): string => String.fromCharCode(...bytes).replace(/[\0 ]+$/, "");
const slotBase = (slot: number): number => PRESET_SLOT_BASE + slot * PRESET_SLOT_STRIDE;

function* readPreset(slot: number): Talk<PresetEntry> {
  const [probe] = yield* read(slotBase(slot) + SLOT_PROBE, 1, 1);
  if (probe === 0xff) return { empty: true };
  return { empty: false, name: ascii(yield* read(slotBase(slot) + SLOT_NAME, 16, 8)) };
}

function* open({ password }: OpenOptions): Dialogue<Request, Answer, Opened> {
  // the tool says hello twice
  for (let n = 0; n < 2; n += 1) {
    const reply = yield { kind: "hello" };
    if (reply.kind !== "hello" || reply.value !== SENDER_TOOL) return ok({ access: "foreign" });
  }
  const lock = yield* readLock();
  if (!lock.ok) return lock;
  if (lock.value.unit !== true) return ok({ access: "open", lock: lock.value });
  if (password === undefined) return ok({ access: "locked" });
  const fits = yield* passwordFits(password);
  if (!fits.ok) return fits;
  return ok(fits.value ? { access: "open", lock: lock.value } : { access: "rejected" });
}

/**
 * The tool's connect without `0x0018`, which holds the unit's password and is read for a locked unit alone, and the slot names
 * come right after their probes instead of in a second pass.
 */
function* load(): Dialogue<Request, Answer, Loaded<DeviceState>> {
  const presets: PresetEntry[] = [];
  for (let slot = 0; slot < PRESET_SLOT_COUNT; slot += 1) presets.push(yield* readPreset(slot));
  const state = yield* readState();
  return state.ok ? ok({ state: state.value, presets }) : state;
}

function* readState(): Dialogue<Request, Answer, DeviceState> {
  const sensitivity = yield* read(SENSITIVITY_BASE, 4, 4);
  return decodeImage(yield* read(IMAGE_BASE, IMAGE_LENGTH, BLOCK_READ), sensitivity);
}

const STEREO = 1;
/** In `Stereo` the tool writes every input edit to both records, and the device expects them equal. */
function coupled(state: DeviceState, path: string): readonly string[] {
  const rest = /^in\.[01](\..+)$/.exec(path)?.[1];
  return state.inputMode === STEREO && rest !== undefined ? [`in.0${rest}`, `in.1${rest}`] : [path];
}

/** The device's copy of input A onto input B when the mode becomes `Stereo`; notches stay the device's. */
function asStereo(state: DeviceState): DeviceState {
  const [a, b] = state.inputs;
  return { ...state, inputs: [a, { ...a, source: b.source, notches: b.notches, activeNotches: b.activeNotches }] };
}

export const i2600Driver: DeviceDriver<DeviceState, Request, Answer, Frame> = {
  encode: encodeRequest,
  packet: encodeRequest,
  framer() {
    const reader = new FrameReader();
    return (chunk) => reader.push(chunk);
  },
  answered: () => true,
  answer,

  open,
  load,
  read: readState,
  *preset(slot) {
    return ok(yield* readPreset(slot));
  },
  lockState: readLock,
  goodbye: { kind: "disconnect" },
  meterRequests: [{ kind: "poll", base: 0 }, { kind: "poll", base: 4 }],
  meters(reply) {
    if (reply.kind !== "meters") return undefined;
    // amplitude-linear counts; the device's own reference is not known (parameters.md, *Metering*)
    return { first: reply.base, levels: reply.words.map((word) => (word === 0 ? null : 20 * Math.log10(word))), limiting: reply.acting, clipping: reply.clipping };
  },

  blank() {
    const state = decodeImage(new Uint8Array(IMAGE_LENGTH), new Uint8Array(4));
    if (!state.ok) throw new Error(state.error.message);
    return state.value;
  },
  predict: (state, request) => applyRequest(state, request),
  plan,
  operations: OPERATIONS,
  operation,
  effectsOfChange,
  effectsOfOperation: (_state, action) => effectsOfOperation(action),

  presetName: (state) => ascii(state.presetName),

  view: (state): CanonicalState => viewOf(BLOCKS, state),
  edit(state, change) {
    let next: Result<DeviceState> = ok(state);
    for (const path of coupled(state, change.path)) if (next.ok) next = editOf(BLOCKS, next.value, { ...change, path });
    return next.ok && state.inputMode !== STEREO && next.value.inputMode === STEREO ? ok(asStereo(next.value)) : next;
  },
  restore: (state, target) => restoreOf(BLOCKS, state, target),
  coverage: Object.fromEntries(Object.entries(BLOCKS).map(([path, fields]) => [path, Object.fromEntries(Object.entries(fields).map(([name, spec]) => [name, spec.access]))])),
};
