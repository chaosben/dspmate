/**
 * PHONIC i2600 — the device state after a request, where that is known.
 *
 * Source: the read-backs in protocol/parameters.md. The corpus test holds this to
 * every capture: a connect must read the image before it plus the writes in between.
 *
 * `undefined` means the effect is not known, and the caller reads the device again:
 * - the switch to `Stereo`: the device overwrites input B with input A; twelve points are measured, the
 *   notch block, the PEQ bypass byte, mute and EQ bypass are not (*Input mode*);
 * - an input source on channel B, which only `Copy IN` sends and whose effect was never seen;
 * - `Clear Live` while notches are inserted: which count as fixed is measured once;
 * - an EQ band of the block that is not selected — the tool never sends one;
 * - a recall of a slot whose content the caller has not read.
 *
 * The notch slots and their mask are written by the device while a hunt runs (`DEVICE_WRITTEN_OFFSETS`);
 * they are carried as last read and are no prediction then.
 */

import { PRESET_SLOT_BASE, PRESET_SLOT_COUNT, PRESET_SLOT_STRIDE } from "./memory-map.ts";
import type { Request } from "./requests.ts";
import {
  IMAGE_BASE, IMAGE_LENGTH, SENSITIVITY_BASE, decodeImage, encodeImage,
  type DeviceState, type InputState, type OutputState, type PeqBandState,
} from "./state.ts";

/** Slot index (0-based) → its 576 bytes, for the slots the caller has read or written. */
export type SlotBank = ReadonlyMap<number, Uint8Array>;
const NO_SLOTS: SlotBank = new Map();

export const isInput = (channel: number): channel is 0 | 1 => channel === 0 || channel === 1;

export function withInput(state: DeviceState, channel: number, change: (input: InputState) => InputState): DeviceState {
  const inputs: [InputState, InputState] = [...state.inputs];
  inputs[channel as 0 | 1] = change(inputs[channel as 0 | 1]);
  return { ...state, inputs };
}
export function withOutput(state: DeviceState, channel: number, change: (output: OutputState) => OutputState): DeviceState {
  return { ...state, outputs: state.outputs.map((output, k) => (k === channel - 2 ? change(output) : output)) };
}

/** Patch bytes at a memory address; what lies outside the modelled state changes nothing here. */
function patch(state: DeviceState, address: number, bytes: Uint8Array): DeviceState | undefined {
  const image = encodeImage(state);
  const sensitivity = Uint8Array.from(state.sensitivity);
  bytes.forEach((value, n) => {
    const target = address + n;
    if (target >= IMAGE_BASE && target < IMAGE_BASE + IMAGE_LENGTH) image[target - IMAGE_BASE] = value;
    else if (target >= SENSITIVITY_BASE && target < SENSITIVITY_BASE + 4) sensitivity[target - SENSITIVITY_BASE] = value;
  });
  const next = decodeImage(image, sensitivity);
  return next.ok ? { ...next.value, heldCellQ: state.heldCellQ } : undefined;
}

function setPeqBand(bands: readonly PeqBandState[], request: Extract<Request, { kind: "eqBand" }>): PeqBandState[] {
  const { type, frequency, q, gain, bypassed } = request;
  return bands.map((band, n) => (n === request.band ? { type, frequency, q, gain, bypassed: bypassed === 1 } : band));
}

function applyAgc(input: InputState, request: Extract<Request, { kind: "agc" }>): InputState {
  const { group, value1, value2 } = request;
  const change = (part: Partial<InputState["agc"]>): InputState => ({ ...input, agc: { ...input.agc, ...part } });
  switch (group) {
    case 0: return change({ bypassed: value2 === 1 });
    case 1: return change({ expTime: value1, expThreshold: value2 });
    case 2: return change({ cmpTime: value1, cmpThreshold: value2 });
    case 3: return change({ holdThreshold: value2 });
    case 4: return change({ expRatio: value2 });
    default: return change({ cmpRatio: value2 });
  }
}

export function applyRequest(state: DeviceState, request: Request, slots: SlotBank = NO_SLOTS): DeviceState | undefined {
  switch (request.kind) {
    case "hello": case "disconnect": case "poll": case "read": case "digitalInputQuery": case "sourceBracket": case "afterDownload":
      return state;
    case "gain":
      return isInput(request.channel)
        ? withInput(state, request.channel, (input) => ({ ...input, gain: request.raw }))
        : withOutput(state, request.channel, (output) => ({ ...output, gain: request.raw, inverted: request.inverted === 1 }));
    case "delay": {
      const delay = { coarse: request.coarse, fine: request.fine };
      return isInput(request.channel)
        ? withInput(state, request.channel, (input) => ({ ...input, delay }))
        : withOutput(state, request.channel, (output) => ({ ...output, delay }));
    }
    case "mute": {
      const muted = request.on === 1;
      return isInput(request.channel)
        ? withInput(state, request.channel, (input) => ({ ...input, muted }))
        : withOutput(state, request.channel, (output) => ({ ...output, muted }));
    }
    case "source":
      if (request.channel === 1) return undefined;
      return request.channel === 0
        ? withInput(state, 0, (input) => ({ ...input, source: request.source }))
        : withOutput(state, request.channel, (output) => ({ ...output, source: request.source }));
    case "eqBypass": {
      const on = (channel: number): boolean => (request.mask & (1 << channel)) !== 0;
      const [a, b] = state.inputs;
      return {
        ...state,
        inputs: [{ ...a, eqBypassed: on(0) }, { ...b, eqBypassed: on(1) }],
        outputs: state.outputs.map((output, k) => ({ ...output, eqBypassed: on(2 + k) })),
      };
    }
    case "eqBand": {
      if (!isInput(request.channel)) return withOutput(state, request.channel, (output) => ({ ...output, peq: setPeqBand(output.peq, request) }));
      const graphic = request.frequency === 0;
      if (graphic !== (state.inputs[request.channel].eqMode === 0)) return undefined;
      return withInput(state, request.channel, (input) =>
        graphic
          ? { ...input, geq: input.geq.map((gain, n) => (n === request.band ? request.gain : gain)) }
          : { ...input, peq: setPeqBand(input.peq, request) },
      );
    }
    case "eqMode":
      return withInput(state, request.channel, (input) => ({ ...input, eqMode: request.mode }));
    case "gate": {
      const { threshold, release, attack } = request;
      return withInput(state, request.channel, (input) => ({ ...input, gate: { bypassed: request.bypassed === 1, threshold, release, attack } }));
    }
    case "agc":
      return withInput(state, request.channel, (input) => applyAgc(input, request));
    case "subFbkSelector":
      return withInput(state, request.channel, (input) => ({ ...input, subFbkSelector: request.selector }));
    case "feedbackEliminator": {
      const { notchFix, type, liftAfter } = request;
      return withInput(state, request.channel, (input) => ({
        ...input, eliminator: { active: request.active === 1, notchFix, type, liveLift: request.liveLift === 1, liftAfter },
      }));
    }
    case "clearNotches":
      if (request.scope === 0 && state.inputs[request.channel as 0 | 1].activeNotches !== 0) return undefined;
      return withInput(state, request.channel, (input) => ({ ...input, activeNotches: 0 }));
    case "subHarmonics": {
      const { mix, filter } = request;
      return withInput(state, request.channel, (input) => ({ ...input, subHarmonics: { bypassed: request.bypassed === 1, mix, filter } }));
    }
    case "crossoverCellQ":
      return { ...state, heldCellQ: request.q };
    case "crossover": {
      if (state.heldCellQ === undefined) return undefined;
      const { frequency1, type, q1, frequency2 } = request;
      const filter = { frequency1, type, q1, frequency2, q2: state.heldCellQ };
      return withOutput(state, request.channel, (output) => (request.filter === 0 ? { ...output, highPass: filter } : { ...output, lowPass: filter }));
    }
    case "compressor": {
      const { threshold, ratio, knee, release, attack } = request;
      return withOutput(state, request.channel, (output) => ({ ...output, compressor: { threshold, ratio, knee, release, attack } }));
    }
    case "makeup":
      return withOutput(state, request.channel, (output) => ({ ...output, makeup: request.raw }));
    case "limiter": {
      const { attack, release, amplitude } = request;
      return withOutput(state, request.channel, (output) => ({ ...output, limiter: { attack, release, amplitude } }));
    }
    case "inputMode":
      return request.mode === 0 ? { ...state, inputMode: 0 } : undefined;
    case "toneGenerator":
      return { ...state, toneGenerator: { frequency: request.frequency, level: request.level } };
    case "sensitivity":
      return { ...state, sensitivity: [request.speech, request.lowMusic, request.midMusic, request.highMusic] };
    case "writeByte":
      return patch(state, request.address, Uint8Array.of(request.value));
    case "writeMemory":
      return patch(state, request.address, request.data.subarray(0, request.count));
    case "recall": {
      const slot = slots.get(request.slot);
      if (slot === undefined) return undefined;
      const content = decodeImage(slot, Uint8Array.from(state.sensitivity));
      return content.ok ? { ...content.value, heldCellQ: state.heldCellQ } : undefined;
    }
  }
}

/** The slot contents after a memory write into the slot area; every other request leaves them. */
export function applyToSlots(slots: SlotBank, request: Request): SlotBank {
  if (request.kind !== "writeMemory" || request.address < PRESET_SLOT_BASE) return slots;
  const slot = Math.floor((request.address - PRESET_SLOT_BASE) / PRESET_SLOT_STRIDE);
  if (slot >= PRESET_SLOT_COUNT) return slots;
  const offset = request.address - PRESET_SLOT_BASE - slot * PRESET_SLOT_STRIDE;
  const known = slots.get(slot);
  const next = new Map(slots);
  // a store writes a slot in order from its first byte; joining one midway leaves it unknown
  if (known === undefined && offset !== 0) return slots;
  const content = new Uint8Array(known ?? new Uint8Array(PRESET_SLOT_STRIDE));
  content.set(request.data.subarray(0, Math.min(request.count, PRESET_SLOT_STRIDE - offset)), offset);
  return next.set(slot, content);
}
