/** t.racks DSP 206 — the device driver: the wire, the conversations, the state and its canonical side. */

import { editOf, restoreOf, viewOf } from "../block-table.ts";
import type { DeviceDriver, Dialogue, Loaded, OpenOptions, Opened, PresetEntry } from "../driver.ts";
import { fail, ok, type Result } from "../result.ts";
import { UNANSWERED, decodeAnswer, type Answer } from "./answers.ts";
import { applyRequest } from "./apply.ts";
import { BLOCKS, SCALES } from "./blocks.ts";
import { IMAGE_BLOCKS, USER_SLOTS, encodeRequest, toReport, type Request } from "./commands.ts";
import { decodeReport, type Frame } from "./frame.ts";
import { BLOCK_STRIDE } from "./image.ts";
import { OPERATIONS, PASSWORD, effectsOfOperation, linkGroupOf, operation, plan } from "./plan.ts";
import { METER_CHANNELS, SILENCE_WORD, meterDb } from "./poll.ts";
import { IMAGE_LENGTH, decodeImage, type DeviceState } from "./state.ts";

type Talk<T> = Generator<Request, T, Answer>;

function* ask<K extends Answer["kind"]>(request: Request, kind: K): Talk<Extract<Answer, { kind: K }>> {
  const reply = yield request;
  if (reply.kind !== kind) throw new Error(`${request.kind} was answered with ${reply.kind}`);
  return reply as Extract<Answer, { kind: K }>;
}

function* open({ password, accepts }: OpenOptions): Dialogue<Request, Answer, Opened> {
  if (password !== undefined && !PASSWORD.test(password)) return fail("field-out-of-range", "the password must be four ASCII characters");
  yield* ask({ kind: "connect" }, "connect");
  const identity = (yield* ask({ kind: "identify" }, "identity")).text;
  if (!accepts(identity)) return ok({ identity, access: "foreign" });
  const { locked, pts } = yield* ask({ kind: "lockState" }, "lockState");
  // the tool asks for the PTS password first when both locks are set
  if (pts.enabled && pts.now >= pts.time) return ok({ identity, access: "expired" });
  if (!locked) return ok({ identity, access: "open" });
  if (password === undefined) return ok({ identity, access: "locked" });
  const { accepted } = yield* ask({ kind: "unlock", selector: 0, password: Uint8Array.from(password, (c) => c.charCodeAt(0)) }, "unlock");
  return ok({ identity, access: accepted ? "open" : "rejected" });
}

function* readPreset(slot: number): Talk<PresetEntry> {
  // the name of `F00` is not readable
  if (slot === 0) return { empty: false };
  const { name } = yield* ask({ kind: "presetName", slot: slot - 1 }, "presetName");
  return { empty: false, name: SCALES.name.view(name) ?? "" };
}

function* readState(): Dialogue<Request, Answer, DeviceState> {
  const image = new Uint8Array(IMAGE_LENGTH);
  for (let block = 0; block < IMAGE_BLOCKS; block += 1) {
    const reply = yield* ask({ kind: "imageBlock", block }, "imageBlock");
    if (reply.block !== block) return fail("answer-unexpected", `asked for image block ${block}, got ${reply.block}`);
    image.set(reply.bytes, block * BLOCK_STRIDE);
  }
  return decodeImage(image);
}

/** `F00` has carried this name in every read. */
const FACTORY_NAME = "Default Preset";
const presetName = (state: DeviceState): string => SCALES.name.view(state.presetName) ?? "";

function* load(): Dialogue<Request, Answer, Loaded<DeviceState>> {
  yield* ask({ kind: "storeFlags" }, "storeFlags");
  const { slot } = yield* ask({ kind: "currentPreset" }, "currentPreset");
  const presets: PresetEntry[] = [];
  for (let slot = 0; slot <= USER_SLOTS; slot += 1) presets.push(yield* readPreset(slot));
  const state = yield* readState();
  if (!state.ok) return state;
  yield* ask({ kind: "endConnect" }, "ack");
  // slot 0 is also the answer after the tool opened a file, whose own name then stands in the state
  const known = slot <= USER_SLOTS && (slot !== 0 || presetName(state.value) === FACTORY_NAME);
  return ok({ state: state.value, presets, ...(known ? { slot } : {}) });
}

/** Blocks a link group shares: all of a strip but its name and its own link. */
function coupled(state: DeviceState, path: string): readonly string[] {
  const match = /^(in|out)\.(\d)\.(.+)$/.exec(path);
  if (match === null || match[3] === "name" || match[3] === "link") return [path];
  const [, side, index, rest] = match;
  const base = side === "in" ? 0 : 2;
  const channel = base + Number(index);
  if (channel >= base + (side === "in" ? 2 : 6)) return [path];
  return linkGroupOf(state, channel).map((member) => `${side}.${member - base}.${rest}`);
}

export const dsp206Driver: DeviceDriver<DeviceState, Request, Answer, Frame> = {
  encode: (request) => encodeRequest(request),
  packet: (request) => toReport(encodeRequest(request)),
  framer: () => (report) => {
    const frame = decodeReport(report);
    return frame.ok ? { frames: [frame.value], errors: [] } : { frames: [], errors: [frame.error] };
  },
  answered: (request) => !UNANSWERED.has(request.kind),
  answer: decodeAnswer,

  open,
  load,
  read: readState,
  *preset(slot) {
    return ok(yield* readPreset(slot));
  },
  goodbye: { kind: "disconnect" },
  meterRequests: [{ kind: "poll" }],
  meters(reply) {
    if (reply.kind !== "poll") return undefined;
    const { words, limitFlags } = reply.poll;
    return {
      first: 0,
      levels: METER_CHANNELS.map((channel) => (words[channel] <= SILENCE_WORD ? null : meterDb(words[channel]))),
      limiting: Array.from({ length: 6 }, (_, n) => (limitFlags & (1 << n)) !== 0),
    };
  },

  blank() {
    const state = decodeImage(new Uint8Array(IMAGE_LENGTH));
    if (!state.ok) throw new Error(state.error.message);
    const { inputs, outputs, ...rest } = state.value;
    // an uncoupled strip leads itself
    const [a, b] = inputs;
    return { ...rest, inputs: [{ ...a, linkMask: 1 }, { ...b, linkMask: 2 }], outputs: outputs.map((output, n) => ({ ...output, linkMask: 1 << n })) };
  },
  predict: (state, request) => applyRequest(state, request),
  plan,
  operations: OPERATIONS,
  operation,
  effectsOfChange: () => [],
  effectsOfOperation: (_state, action) => effectsOfOperation(action),

  presetName,

  view: (state) => viewOf(BLOCKS, state),
  /**
   * An edit to one strip of a link group is an edit to the group. The device passes a leader's gain on by
   * itself; for the other blocks the plan reads back and writes whatever a member did not take over.
   */
  edit(state, change) {
    let next: Result<DeviceState> = ok(state);
    for (const path of coupled(state, change.path)) if (next.ok) next = editOf(BLOCKS, next.value, { ...change, path });
    return next;
  },
  restore: (state, target) => restoreOf(BLOCKS, state, target),
  coverage: Object.fromEntries(Object.entries(BLOCKS).map(([path, fields]) => [path, Object.fromEntries(Object.entries(fields).map(([name, spec]) => [name, spec.access]))])),
};
