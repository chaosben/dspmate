/**
 * PHONIC i2600 — the requests that turn one device state into another, and the device's operations.
 *
 * Only frames the original tool sends, in the shapes it sends them. What that asks for beyond one
 * frame per block:
 * - a crossover write is the pair `0x19`, `0x04`;
 * - `0x05` reaches only the EQ the strip has selected; the other one's bytes go out singly over `0x11`, as
 *   the tool's `Copy IN` does — except its band bypasses, which no capture shows on that path: then the
 *   strip selects its PEQ for the write and returns;
 * - `EQ Byp` carries all eight channels;
 * - a sub-harmonics write says whether mix/bypass or the filter was touched;
 * - an input source change is wrapped in the tool's four `0x20` frames, whose purpose is `unknown`.
 *
 * Mutes go first and unmutes last, so a larger change is not heard halfway.
 */

import { PANEL_LOCK, PASSWORD_BASE, SYSTEM_LOCK, passwordBytes } from "./lock.ts";
import { fail, ok, type Result } from "../result.ts";
import { Planner, same, type Effect, type Operation, type OperationKind, type Plan } from "../driver.ts";
import { applyRequest, isInput } from "./apply.ts";
import { AGC_GROUP } from "./commands.ts";
import { INPUT_RECORD_A, INPUT_RECORD_B, PRESET_SLOT_BASE, PRESET_SLOT_COUNT, PRESET_SLOT_STRIDE } from "./memory-map.ts";
import { WRITE_MAX_COUNT, encodeRequest, type Request } from "./requests.ts";
import { IMAGE_BASE, PRESET_NAME_LENGTH, encodeImage, eqBypassMask, type DeviceState, type FilterState, type InputState, type PeqBandState } from "./state.ts";

type Steps = Planner<DeviceState, Request>;
const CHANNELS = [0, 1, 2, 3, 4, 5, 6, 7] as const;
const flag = (on: boolean): number => (on ? 1 : 0);
const channelOf = (state: DeviceState, channel: number) => {
  const found = isInput(channel) ? state.inputs[channel] : state.outputs[channel - 2];
  if (found === undefined) throw new RangeError(`channel ${channel} does not exist`);
  return found;
};

/** State a plan cannot produce: the tool has no request for it, or only a rewrite of the whole block. */
function unreachable(before: DeviceState, after: DeviceState): string | undefined {
  if (!same(before.presetName, after.presetName) || before.presetMarker !== after.presetMarker) return "the preset name and marker change only with a store or recall";
  if (before.inputs[1].source !== after.inputs[1].source) return "the tool sets one source for both inputs, on input A";
  if (!before.outputs.every((output, k) => same(output.name, after.outputs[k]?.name))) return "an output name is written only together with the whole device";
  if (!same(before.unexplained, after.unexplained)) return "bytes without a known meaning are never written";
  return undefined;
}

const peqRequest = (channel: number, band: number, value: PeqBandState): Request => ({ kind: "eqBand", channel, band, ...value, bypassed: flag(value.bypassed) });

function planPeq(steps: Steps, channel: number, target: readonly PeqBandState[]): void {
  target.forEach((band, n) => {
    if (!same(channelOf(steps.current, channel).peq[n], band)) steps.send(peqRequest(channel, n, band));
  });
}

function planEq(steps: Steps, channel: 0 | 1, target: InputState): void {
  const now = (): InputState => steps.current.inputs[channel];
  if (now().eqMode !== target.eqMode) steps.send({ kind: "eqMode", channel, mode: target.eqMode });
  if (target.eqMode === 1) planPeq(steps, channel, target.peq);
  else {
    target.geq.forEach((gain, band) => {
      if (now().geq[band] !== gain) steps.send({ kind: "eqBand", channel, band, bypassed: 0, type: 0, frequency: 0, q: 0, gain });
    });
    if (now().peq.some((band, n) => band.bypassed !== target.peq[n]?.bypassed)) {
      steps.together(() => {
        steps.send({ kind: "eqMode", channel, mode: 1 });
        planPeq(steps, channel, target.peq);
        steps.send({ kind: "eqMode", channel, mode: 0 });
      });
    }
  }
  // what is left differs only in the EQ that is not selected
  const base = channel === 0 ? INPUT_RECORD_A : INPUT_RECORD_B;
  const have = encodeImage(steps.current);
  const want = encodeImage({ ...steps.current, inputs: steps.current.inputs.map((input, n) => (n === channel ? { ...input, geq: target.geq, peq: target.peq } : input)) as [InputState, InputState] });
  for (let address = base + 0x14; address <= base + 0x45; address += 1) {
    const value = want[address - IMAGE_BASE] ?? 0;
    if (have[address - IMAGE_BASE] !== value) steps.send({ kind: "writeByte", address, value });
  }
}

function planAgc(steps: Steps, channel: 0 | 1, target: InputState["agc"]): void {
  const send = (group: number, value1: number, value2: number, changed: boolean): void => {
    if (changed) steps.send({ kind: "agc", channel, group, value1, value2 });
  };
  const now = steps.current.inputs[channel].agc;
  send(AGC_GROUP.bypass, 0, flag(target.bypassed), now.bypassed !== target.bypassed);
  send(AGC_GROUP.expansion, target.expTime, target.expThreshold, now.expTime !== target.expTime || now.expThreshold !== target.expThreshold);
  send(AGC_GROUP.compression, target.cmpTime, target.cmpThreshold, now.cmpTime !== target.cmpTime || now.cmpThreshold !== target.cmpThreshold);
  send(AGC_GROUP.hold, 0, target.holdThreshold, now.holdThreshold !== target.holdThreshold);
  send(AGC_GROUP.expansionRatio, 0, target.expRatio, now.expRatio !== target.expRatio);
  send(AGC_GROUP.compressionRatio, 0, target.cmpRatio, now.cmpRatio !== target.cmpRatio);
}

function planInput(steps: Steps, channel: 0 | 1, target: InputState): void {
  const now = (): InputState => steps.current.inputs[channel];
  if (now().gain !== target.gain) steps.send({ kind: "gain", channel, raw: target.gain, inverted: 0 });
  if (!same(now().delay, target.delay)) steps.send({ kind: "delay", channel, ...target.delay });
  if (now().source !== target.source) {
    const bracket = (step: number): void => steps.send({ kind: "sourceBracket", constant2: 2, step, constant1: 1 });
    steps.together(() => {
      bracket(0x01ac);
      bracket(0x01aa);
      steps.send({ kind: "source", channel, source: target.source });
      bracket(0x01ad);
      bracket(0x01ab);
    });
  }
  if (!same(now().gate, target.gate)) steps.send({ kind: "gate", channel, ...target.gate, bypassed: flag(target.gate.bypassed) });
  planAgc(steps, channel, target.agc);
  planEq(steps, channel, target);
  if (now().subFbkSelector !== target.subFbkSelector) steps.send({ kind: "subFbkSelector", channel, selector: target.subFbkSelector });
  if (!same(now().eliminator, target.eliminator)) {
    const { active, liveLift, ...rest } = target.eliminator;
    steps.send({ kind: "feedbackEliminator", channel, ...rest, active: flag(active), liveLift: flag(liveLift) });
  }
  const sub = target.subHarmonics;
  if (now().subHarmonics.bypassed !== sub.bypassed || now().subHarmonics.mix !== sub.mix) {
    steps.send({ kind: "subHarmonics", channel, group: 0, bypassed: flag(sub.bypassed), mix: sub.mix, filter: now().subHarmonics.filter });
  }
  if (now().subHarmonics.filter !== sub.filter) steps.send({ kind: "subHarmonics", channel, group: 1, bypassed: flag(sub.bypassed), mix: sub.mix, filter: sub.filter });
}

function planOutput(steps: Steps, channel: number, target: DeviceState["outputs"][number]): void {
  const now = (): DeviceState["outputs"][number] => {
    const output = steps.current.outputs[channel - 2];
    if (output === undefined) throw new RangeError(`channel ${channel} is no output`);
    return output;
  };
  const crossover = (filter: 0 | 1, have: FilterState, want: FilterState): void => {
    if (same(have, want)) return;
    const { q2, ...rest } = want;
    steps.together(() => {
      steps.send({ kind: "crossoverCellQ", q: q2 });
      steps.send({ kind: "crossover", channel, filter, ...rest });
    });
  };
  if (now().source !== target.source) steps.send({ kind: "source", channel, source: target.source });
  if (now().gain !== target.gain || now().inverted !== target.inverted) steps.send({ kind: "gain", channel, raw: target.gain, inverted: flag(target.inverted) });
  if (!same(now().delay, target.delay)) steps.send({ kind: "delay", channel, ...target.delay });
  if (!same(now().compressor, target.compressor)) steps.send({ kind: "compressor", channel, ...target.compressor });
  if (now().makeup !== target.makeup) steps.send({ kind: "makeup", channel, raw: target.makeup });
  if (!same(now().limiter, target.limiter)) steps.send({ kind: "limiter", channel, ...target.limiter });
  crossover(0, now().highPass, target.highPass);
  crossover(1, now().lowPass, target.lowPass);
  planPeq(steps, channel, target.peq);
}

/**
 * Notches are left out: the device places them, and only `clearNotches` removes them. Switching to `Stereo`
 * ends the plan at once, because the device then rewrites input B.
 */
export function plan(before: DeviceState, after: DeviceState): Result<Plan<Request>> {
  const obstacle = unreachable(before, after);
  if (obstacle !== undefined) return fail("not-writable", obstacle);
  const steps: Steps = new Planner(before, applyRequest);
  const mutes = (on: boolean): void => {
    for (const channel of CHANNELS) {
      const target = channelOf(after, channel).muted;
      if (target === on && channelOf(steps.current, channel).muted !== target) steps.send({ kind: "mute", channel, on: flag(on) });
    }
  };
  mutes(true);
  if (before.inputMode !== after.inputMode) steps.send({ kind: "inputMode", mode: after.inputMode });
  if (!same(steps.current.toneGenerator, after.toneGenerator)) steps.send({ kind: "toneGenerator", ...after.toneGenerator });
  if (!same(steps.current.sensitivity, after.sensitivity)) {
    const [speech, lowMusic, midMusic, highMusic] = after.sensitivity;
    steps.send({ kind: "sensitivity", channel: 0, speech, lowMusic, midMusic, highMusic });
  }
  planInput(steps, 0, after.inputs[0]);
  planInput(steps, 1, after.inputs[1]);
  after.outputs.forEach((output, k) => planOutput(steps, 2 + k, output));
  for (const channel of CHANNELS) {
    if (channelOf(steps.current, channel).eqBypassed !== channelOf(after, channel).eqBypassed) {
      steps.send({ kind: "eqBypass", channel, mask: eqBypassMask(steps.current) ^ (1 << channel) });
    }
  }
  mutes(false);
  return steps.finish(encodeRequest);
}

/** A store is 153 memory writes: the slot, then the name in both places the tool shows it, then the slot index. */
function store(state: DeviceState, slot: number, name: string): Result<Plan<Request>> {
  if (!/^[\x20-\x7e]{1,16}$/.test(name)) return fail("field-out-of-range", `a preset name is 1…${PRESET_NAME_LENGTH} ASCII characters`);
  const presetName = Uint8Array.from(name.padEnd(PRESET_NAME_LENGTH), (character) => character.charCodeAt(0));
  const steps: Steps = new Planner(state, applyRequest);
  const write = (address: number, bytes: Uint8Array): void => {
    for (let offset = 0; offset < bytes.length; offset += WRITE_MAX_COUNT) {
      const part = bytes.subarray(offset, offset + WRITE_MAX_COUNT);
      const data = new Uint8Array(WRITE_MAX_COUNT);
      data.set(part);
      steps.send({ kind: "writeMemory", address: address + offset, count: part.length, data });
    }
  };
  steps.together(() => {
    write(PRESET_SLOT_BASE + slot * PRESET_SLOT_STRIDE, encodeImage({ ...state, presetName, presetMarker: 1 }));
    write(0x0260, presetName);
    write(0x0000, presetName);
    write(0x001f, Uint8Array.of(slot));
  });
  return steps.finish(encodeRequest);
}

const slotExists = (slot: number): boolean => Number.isInteger(slot) && slot >= 0 && slot < PRESET_SLOT_COUNT;

export const OPERATIONS: readonly OperationKind[] = ["recall", "store", "clearNotches", "lockPanel", "lockUnit", "unlockUnit"];

const flagWrite = (address: number, on: boolean): Request => ({ kind: "writeByte", address, value: on ? 1 : 0 });

export function operation(state: DeviceState, action: Operation): Result<Plan<Request>> {
  switch (action.kind) {
    case "recall":
      if (!slotExists(action.slot)) return fail("field-out-of-range", `preset slot ${action.slot} does not exist`);
      return ok({ requests: [{ kind: "recall", slot: action.slot }], complete: false, firstStep: 1 });
    case "store":
      if (!slotExists(action.slot)) return fail("field-out-of-range", `preset slot ${action.slot} does not exist`);
      return store(state, action.slot, action.name);
    case "clearNotches": {
      if (!isInput(action.input)) return fail("field-out-of-range", `input ${action.input} does not exist`);
      const steps: Steps = new Planner(state, applyRequest);
      steps.send({ kind: "clearNotches", channel: action.input, scope: action.scope === "all" ? 1 : 0 });
      return steps.finish(encodeRequest);
    }
    case "lockPanel":
      return ok({ requests: [flagWrite(PANEL_LOCK, action.on)], complete: true, firstStep: 1 });
    case "unlockUnit":
      return ok({ requests: [flagWrite(SYSTEM_LOCK, false)], complete: true, firstStep: 1 });
    case "lockUnit": {
      const digits = passwordBytes(action.password);
      if (digits === undefined) return fail("field-out-of-range", "the password must be six digits");
      // unlocked while the digits change: a link that breaks in between must not leave a password nobody knows
      const requests = [
        flagWrite(SYSTEM_LOCK, false),
        ...Array.from(digits, (value, n): Request => ({ kind: "writeByte", address: PASSWORD_BASE + n, value })),
        flagWrite(SYSTEM_LOCK, true),
      ];
      return ok({ requests, complete: true, firstStep: requests.length });
    }
    default:
      return fail("unsupported-operation", `the i2600 has no "${action.kind}"`);
  }
}

export function effectsOfChange(before: DeviceState, after: DeviceState): readonly Effect[] {
  if (before.inputMode !== 0 || after.inputMode !== 1) return [];
  // measured at twelve parameters, `probable` for the rest of the strip (parameters.md, Input mode)
  return [{ kind: "strip-overwritten", target: { side: "input", index: 1 }, source: { side: "input", index: 0 }, keeps: [] }];
}

export function effectsOfOperation(action: Operation): readonly Effect[] {
  switch (action.kind) {
    case "recall": return [{ kind: "working-state-replaced" }];
    case "store": return [{ kind: "slot-overwritten", slot: action.slot }];
    case "clearNotches": return [{ kind: "notches-removed", target: { side: "input", index: action.input } }];
    case "lockUnit": return [{ kind: "password-replaced" }, { kind: "password-required", when: "always" }];
    default: return [];
  }
}
