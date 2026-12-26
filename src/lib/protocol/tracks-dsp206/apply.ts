/**
 * t.racks DSP 206 — what a tool write does to the device state, for the writes whose effect is
 * exactly their own fields.
 *
 * Source: the read-backs in protocol/parameters.md. Each write below lands in
 * the place of the image that state.ts reads it from, and nowhere else. The corpus test holds that to
 * every capture: the state image a connect reads must equal the image before it with every write in
 * between applied — the closing-connect prediction of the bench, done mechanically.
 *
 * Three writes reach beyond their fields and are modelled from parameters.md:
 * - a channel copy, block for block (`copyChannel`);
 * - a gain write to a channel that leads a link group sets every member's gain as well (*Link*, Kind);
 * - the presets: a recall loads a slot's content but leaves the delay unit as it was (not preset
 *   content) — the test tone fields do take the slot's values, although the generator plays on
 *   (*Test tone*); a store writes its name into the working header and copies the working state into
 *   the slot; a slot write changes the slot only, and not its bytes `0x39d`/`0x39e` (*Presets*, *Tool files*).
 *   Slot contents are not part of the working state: the caller keeps them in a `SlotBank` and passes
 *   it in, and `applyToSlots` carries a write's effect on them.
 *
 * The reboot that ends a Download loads `F00`, whatever preset was current (*Tool files*) — but the delay
 * unit after it is not predictable: it came back `ms` after a re-initialising Download and `m` after the next
 * one (2026-10-02 `_88`, `_109`). So the reboot is not modelled; the corpus test checks the `F00` part on its own.
 *
 * Everything else whose effect is not known returns `undefined`, so a caller cannot mistake a guess for
 * a prediction: a recall of a slot whose content the caller has not seen, any write but gain to a link
 * leader (which members' parameters travel with it is unknown), and the reboot. Requests that change no
 * state (reads, polls, the connect) return the state unchanged.
 */

import type { Request } from "./commands.ts";
import { BLOCK_STRIDE } from "./image.ts";
import { decodeImage, encodeImage, IMAGE_LENGTH, type DeviceState, type InputState, type OutputState, type PeqBandState } from "./state.ts";

/** Requests that read or talk but change no device state. */
const NO_STATE_CHANGE: ReadonlySet<Request["kind"]> = new Set<Request["kind"]>([
  "poll", "connect", "identify", "lockState", "storeFlags", "currentPreset", "presetName", "imageBlock", "endConnect",
  "disconnect", "recordRead", "slotSelect", "slotBlock", "lock", "unlock", "ptsSetup",
  // a store's slot side and the Download's slot and record writes leave the working state alone
  "store", "downloadStart", "recordWrite", "slotWrite",
]);

/**
 * Slot contents as full state images, keyed by the recall's numbering: 0 = `F00`, 1…20 = `U01`…`U20`.
 * Only what the caller has seen — read back, re-read after a recall, or written.
 */
export type SlotBank = ReadonlyMap<number, Uint8Array>;

const NO_SLOTS: SlotBank = new Map();

/** The first image offset a slot write does not reach (see `applyToSlots`). */
const SLOT_WRITE_END = 0x39d;

type Channel = InputState | OutputState;

function withChannel(state: DeviceState, channel: number, change: (channel: Channel) => Channel): DeviceState {
  if (channel < 2) {
    const inputs = [...state.inputs] as [InputState, InputState];
    inputs[channel] = change(inputs[channel] as InputState) as InputState;
    return { ...state, inputs };
  }
  const outputs = [...state.outputs];
  outputs[channel - 2] = change(outputs[channel - 2] as OutputState) as OutputState;
  return { ...state, outputs };
}

function withInput(state: DeviceState, channel: number, change: (input: InputState) => InputState): DeviceState {
  return withChannel(state, channel, (c) => change(c as InputState));
}

function withOutput(state: DeviceState, channel: number, change: (output: OutputState) => OutputState): DeviceState {
  return withChannel(state, channel, (c) => change(c as OutputState));
}

/** Whether `channel` currently leads a group: its link mask holds a bit other than its own. */
export function leadsLinkGroup(state: DeviceState, channel: number): boolean {
  const own = channel < 2 ? 1 << channel : 1 << (channel - 2);
  const mask = channel < 2 ? state.inputs[channel as 0 | 1].linkMask : (state.outputs[channel - 2]?.linkMask ?? own);
  return (mask & ~own) !== 0;
}

/**
 * `2a <source> <destination>`: the destination takes every block of the source but its name and link
 * mask, and on the outputs its matrix row (source mask and crosspoint levels) — parameters.md *Link and
 * channel copy*.
 */
function copyChannel(state: DeviceState, source: number, destination: number): DeviceState {
  if (source < 2) {
    const from = state.inputs[source as 0 | 1];
    return withInput(state, destination, (to) => ({ ...from, name: to.name, linkMask: to.linkMask }));
  }
  const from = state.outputs[source - 2] as OutputState;
  return withOutput(state, destination, (to) => ({
    ...from, name: to.name, linkMask: to.linkMask, sources: to.sources, crosspoint: to.crosspoint,
  }));
}

/** The members of the group `leader` leads, the leader included, as channel numbers. */
function groupOf(state: DeviceState, leader: number): number[] {
  const side = leader < 2 ? { base: 0, count: 2 } : { base: 2, count: state.outputs.length };
  const mask = leader < 2 ? state.inputs[leader as 0 | 1].linkMask : (state.outputs[leader - 2]?.linkMask ?? 0);
  return Array.from({ length: side.count }, (_, k) => k).filter((k) => (mask & (1 << k)) !== 0).map((k) => side.base + k);
}

/** A recall: the slot's content, with the delay unit the working state had. */
function recall(state: DeviceState, slots: SlotBank, slot: number): DeviceState | undefined {
  const image = slots.get(slot);
  if (image === undefined) return undefined;
  const content = decodeImage(image);
  if (!content.ok) return undefined;
  return { ...content.value, delayUnit: state.delayUnit };
}

/**
 * The state after `request`, or `undefined` when its effect is not modelled (see the module comment).
 * `slots` is needed for a recall only.
 */
export function applyRequest(state: DeviceState, request: Request, slots: SlotBank = NO_SLOTS): DeviceState | undefined {
  if (NO_STATE_CHANGE.has(request.kind)) return state;
  if ("channel" in request && request.kind !== "linkMask" && leadsLinkGroup(state, request.channel)) {
    if (request.kind !== "gain") return undefined;
    return groupOf(state, request.channel).reduce((next, member) => withChannel(next, member, (c) => ({ ...c, gain: request.raw })), state);
  }
  switch (request.kind) {
    case "gain":
      return withChannel(state, request.channel, (c) => ({ ...c, gain: request.raw }));
    case "mute":
      return withChannel(state, request.channel, (c) => ({ ...c, muted: request.on === 1 }));
    case "polarity":
      return withChannel(state, request.channel, (c) => ({ ...c, inverted: request.inverted === 1 }));
    case "delay":
      return withChannel(state, request.channel, (c) => ({ ...c, delay: request.raw }));
    case "highPass":
      return withChannel(state, request.channel, (c) => ({ ...c, highPass: { index: request.index, type: request.type } }));
    case "lowPass":
      return withChannel(state, request.channel, (c) => ({ ...c, lowPass: { index: request.index, type: request.type } }));
    case "peqBand":
      return withChannel(state, request.channel, (c) => {
        const peq = [...c.peq];
        const band: PeqBandState = {
          gain: request.gain, index: request.index, q: request.q, type: request.type, bypassed: request.bypassed === 1,
        };
        peq[request.band] = band;
        return { ...c, peq };
      });
    case "eqBypass":
      return withChannel(state, request.channel, (c) => ({ ...c, eqBypassed: request.bypassed === 1 }));
    case "channelName":
      return withChannel(state, request.channel, (c) => ({ ...c, name: request.name }));
    case "linkMask":
      return withChannel(state, request.channel, (c) => ({ ...c, linkMask: request.mask }));
    case "geqBand":
      return withInput(state, request.channel, (input) => {
        const geq = [...input.geq];
        geq[request.band] = request.gain;
        return { ...input, geq };
      });
    case "geqBypass":
      return withInput(state, request.channel, (input) => ({ ...input, geqBypassed: request.bypassed === 1 }));
    case "gate":
      return withInput(state, request.channel, (input) => ({
        ...input, gate: { attack: request.attack, release: request.release, hold: request.hold, threshold: request.threshold },
      }));
    case "routing":
      return withOutput(state, request.channel, (output) => ({ ...output, sources: request.sources }));
    case "crosspoint":
      return withOutput(state, request.channel, (output) => {
        const crosspoint: [number, number] = [...output.crosspoint];
        crosspoint[request.input] = request.raw;
        return { ...output, crosspoint };
      });
    case "compressor":
      return withOutput(state, request.channel, (output) => ({
        ...output,
        compressor: { ratio: request.ratio, attack: request.attack, release: request.release, knee: request.knee, threshold: request.threshold },
      }));
    case "limiter":
      return withOutput(state, request.channel, (output) => ({
        ...output, limiter: { attack: request.attack, release: request.release, threshold: request.threshold },
      }));
    case "copy":
      return copyChannel(state, request.source, request.destination);
    case "delayUnit":
      return { ...state, delayUnit: request.unit };
    case "testTone":
      return { ...state, testTone: { mode: request.mode, frequency: request.frequency } };
    case "recall":
      return recall(state, slots, request.slot);
    case "storeName":
      // `26 <name>` and `21 <slot>` always go out as a pair; which of the two writes the header is not
      // separable, so the name lands here.
      return { ...state, presetName: request.name };
    default:
      // reboot
      return undefined;
  }
}

/**
 * The slot contents after `request`, given the working state before it. A store copies the working
 * state into its slot, marked as stored by the tool (`0x001` = `ff`); a slot write patches one block
 * of a slot (slot byte from 0, so slot + 1 in the recall's numbering) and needs the slot already known
 * or its block 0 first, since a Download writes every block in order; everything else leaves them.
 * The last block's bytes from `0x39d` on are not taken: a Download wrote `0d 0a` there and the slot read
 * back `00 00` (2026-10-01_298 → _304); whether the slot kept or cleared them is open, both were `00`.
 */
export function applyToSlots(slots: SlotBank, state: DeviceState, request: Request): SlotBank {
  if (request.kind === "store") {
    return new Map(slots).set(request.slot, encodeImage({ ...state, stored: true }));
  }
  if (request.kind !== "slotWrite") return slots;
  const slot = request.slot + 1;
  const known = slots.get(slot);
  const next = new Map(slots);
  if (known === undefined && request.block !== 0) {
    next.delete(slot);
    return next;
  }
  const image = new Uint8Array(known ?? new Uint8Array(IMAGE_LENGTH));
  const offset = request.block * BLOCK_STRIDE;
  image.set(request.bytes.subarray(0, Math.max(0, Math.min(BLOCK_STRIDE, SLOT_WRITE_END - offset))), offset);
  return next.set(slot, image);
}
