/**
 * t.racks DSP 206 — the requests that turn one device state into another, and the device's operations.
 *
 * Every write the tool sends is one block's state, so a plan is one request per block that differs. The one
 * thing that needs care is a link group: the device passes a write to the leader on to the members. A gain
 * is modelled; for every other block of a leader the plan ends after the write and the caller reads again.
 * Groups that are to be dissolved are dissolved first and new masks are set last, so neither the old nor the
 * new coupling touches the values in between.
 *
 * Mutes go first and unmutes last, so a larger change is not heard halfway.
 */

import { fail, ok, type Result } from "../result.ts";
import { Planner, same, type Effect, type Operation, type OperationKind, type Plan, type StripRef } from "../driver.ts";
import { applyRequest, leadsLinkGroup } from "./apply.ts";
import { USER_SLOTS, encodeRequest, type Request } from "./commands.ts";
import type { DeviceState, InputState, OutputState } from "./state.ts";

const PRESET_NAME_LENGTH = 14;
const CHANNELS = [0, 1, 2, 3, 4, 5, 6, 7] as const;
type Steps = Planner<DeviceState, Request>;
const flag = (on: boolean): number => (on ? 1 : 0);
const ownBit = (channel: number): number => 1 << (channel < 2 ? channel : channel - 2);

function channelOf(state: DeviceState, channel: number): InputState | OutputState {
  const found = channel < 2 ? state.inputs[channel as 0 | 1] : state.outputs[channel - 2];
  if (found === undefined) throw new RangeError(`channel ${channel} does not exist`);
  return found;
}

function unreachable(before: DeviceState, after: DeviceState): string | undefined {
  if (!same(before.presetName, after.presetName) || before.stored !== after.stored) return "the preset name and store flag change only with a store or recall";
  if (!same(before.unexplained, after.unexplained)) return "bytes without a known meaning are never written";
  return undefined;
}

function planChannel(steps: Steps, channel: number, after: DeviceState): void {
  const target = channelOf(after, channel);
  const now = (): InputState | OutputState => channelOf(steps.current, channel);
  if (now().gain !== target.gain) steps.send({ kind: "gain", channel, raw: target.gain });
  if (now().inverted !== target.inverted) steps.send({ kind: "polarity", channel, inverted: flag(target.inverted) });
  if (now().delay !== target.delay) steps.send({ kind: "delay", channel, raw: target.delay });
  if (!same(now().highPass, target.highPass)) steps.send({ kind: "highPass", channel, ...target.highPass });
  if (!same(now().lowPass, target.lowPass)) steps.send({ kind: "lowPass", channel, ...target.lowPass });
  target.peq.forEach((band, n) => {
    if (!same(now().peq[n], band)) steps.send({ kind: "peqBand", channel, band: n, ...band, bypassed: flag(band.bypassed) });
  });
  if (now().eqBypassed !== target.eqBypassed) steps.send({ kind: "eqBypass", channel, bypassed: flag(target.eqBypassed) });
  if (!same(now().name, target.name)) steps.send({ kind: "channelName", channel, name: target.name });
  if (channel < 2) {
    const input = after.inputs[channel as 0 | 1];
    const have = (): InputState => steps.current.inputs[channel as 0 | 1];
    if (!same(have().gate, input.gate)) steps.send({ kind: "gate", channel, ...input.gate });
    input.geq.forEach((gain, band) => {
      if (have().geq[band] !== gain) steps.send({ kind: "geqBand", channel, band, gain });
    });
    if (have().geqBypassed !== input.geqBypassed) steps.send({ kind: "geqBypass", channel, bypassed: flag(input.geqBypassed) });
    return;
  }
  const output = target as OutputState;
  const have = (): OutputState => now() as OutputState;
  if (have().sources !== output.sources) steps.send({ kind: "routing", channel, sources: output.sources });
  output.crosspoint.forEach((raw, input) => {
    if (have().crosspoint[input as 0 | 1] !== raw) steps.send({ kind: "crosspoint", channel, input, raw });
  });
  if (!same(have().compressor, output.compressor)) steps.send({ kind: "compressor", channel, ...output.compressor });
  if (!same(have().limiter, output.limiter)) steps.send({ kind: "limiter", channel, ...output.limiter, unknown58: 0 });
}

export function plan(before: DeviceState, after: DeviceState): Result<Plan<Request>> {
  const obstacle = unreachable(before, after);
  if (obstacle !== undefined) return fail("not-writable", obstacle);
  const steps: Steps = new Planner(before, applyRequest);
  const wanted = (channel: number): number => channelOf(after, channel).linkMask;
  for (const channel of CHANNELS) {
    if (channelOf(before, channel).linkMask === wanted(channel)) continue;
    if (!leadsLinkGroup(after, channel) && wanted(channel) !== 0) steps.send({ kind: "linkMask", channel, mask: wanted(channel) });
    else if (leadsLinkGroup(before, channel)) steps.send({ kind: "linkMask", channel, mask: ownBit(channel) });
  }
  const mutes = (on: boolean): void => {
    for (const channel of CHANNELS) {
      const target = channelOf(after, channel).muted;
      if (target === on && channelOf(steps.current, channel).muted !== target) steps.send({ kind: "mute", channel, on: flag(on) });
    }
  };
  mutes(true);
  if (before.delayUnit !== after.delayUnit) steps.send({ kind: "delayUnit", unit: after.delayUnit });
  if (!same(before.testTone, after.testTone)) steps.send({ kind: "testTone", ...after.testTone });
  for (const channel of CHANNELS) planChannel(steps, channel, after);
  mutes(false);
  for (const channel of CHANNELS) {
    if (channelOf(steps.current, channel).linkMask !== wanted(channel)) steps.send({ kind: "linkMask", channel, mask: wanted(channel) });
  }
  return steps.finish(encodeRequest);
}

/** A lock and an unlock carry exactly four ASCII characters (frames.md, `2f`, `2d`). */
export const PASSWORD = /^[\x20-\x7e]{4}$/;

export const OPERATIONS: readonly OperationKind[] = ["recall", "store", "copy", "link", "unlink", "lockUnit"];

const SIDE_SIZE = { input: 2, output: 6 } as const;
/** Protocol channels of strips of one side, ascending; `undefined` when one does not exist. */
function channelsOf(side: StripRef["side"], indices: readonly number[]): number[] | undefined {
  if (!indices.every((index) => Number.isInteger(index) && index >= 0 && index < SIDE_SIZE[side])) return undefined;
  return [...new Set(indices)].sort((a, b) => a - b).map((index) => (side === "input" ? index : index + 2));
}
const strip = (channel: number): StripRef => (channel < 2 ? { side: "input", index: channel } : { side: "output", index: channel - 2 });

/** Channels whose block writes the device passes on to each other, the leader first. */
export function linkGroupOf(state: DeviceState, channel: number): readonly number[] {
  const side = CHANNELS.filter((other) => other < 2 === channel < 2);
  const membersOf = (leader: number): number[] => side.filter((member) => (channelOf(state, leader).linkMask & ownBit(member)) !== 0);
  const leader = side.find((candidate) => membersOf(candidate).includes(channel));
  return leader === undefined ? [channel] : membersOf(leader);
}

export function operation(state: DeviceState, action: Operation): Result<Plan<Request>> {
  const steps: Steps = new Planner(state, applyRequest);
  const noStrip = (): Result<Plan<Request>> => fail("field-out-of-range", "a strip of this operation does not exist");
  switch (action.kind) {
    case "recall":
      if (!Number.isInteger(action.slot) || action.slot < 0 || action.slot > USER_SLOTS) return fail("field-out-of-range", `preset slot ${action.slot} does not exist`);
      // a recall shows the generator as off while it plays on (parameters.md, *Test tone*)
      if (state.testTone.mode !== 0) steps.send({ kind: "testTone", ...state.testTone, mode: 0 });
      steps.send({ kind: "recall", slot: action.slot });
      return steps.finish(encodeRequest);
    case "store":
      if (!new RegExp(`^[\\x20-\\x7e]{1,${PRESET_NAME_LENGTH}}$`).test(action.name)) return fail("field-out-of-range", `a preset name is 1…${PRESET_NAME_LENGTH} ASCII characters`);
      steps.together(() => {
        steps.send({ kind: "storeName", name: Uint8Array.from(action.name.padEnd(PRESET_NAME_LENGTH), (c) => c.charCodeAt(0)) });
        steps.send({ kind: "store", slot: action.slot });
      });
      return steps.finish(encodeRequest);
    case "copy": {
      const [source] = channelsOf(action.source.side, [action.source.index]) ?? [];
      const [destination] = channelsOf(action.destination.side, [action.destination.index]) ?? [];
      if (source === undefined || destination === undefined) return noStrip();
      if (source === destination || action.source.side !== action.destination.side) return fail("field-out-of-range", "a channel is copied onto another one of its side");
      steps.send({ kind: "copy", source, destination });
      return steps.finish(encodeRequest);
    }
    case "link": {
      const channels = channelsOf(action.side, action.indices);
      if (channels === undefined) return noStrip();
      const [leader, ...members] = channels;
      if (leader === undefined || members.length === 0) return fail("field-out-of-range", "a link group is two or more channels of one side");
      if (channels.some((channel) => channelOf(state, channel).linkMask !== ownBit(channel))) {
        return fail("not-writable", "a channel of the new group is already linked; dissolve that group first");
      }
      steps.together(() => {
        for (const member of members) steps.send({ kind: "copy", source: leader, destination: member });
        steps.send({ kind: "linkMask", channel: leader, mask: channels.reduce((mask, channel) => mask | ownBit(channel), 0) });
        for (const member of members) steps.send({ kind: "linkMask", channel: member, mask: 0 });
      });
      return steps.finish(encodeRequest);
    }
    case "unlink": {
      const channels = channelsOf(action.side, action.indices);
      if (channels === undefined) return noStrip();
      const released = [...new Set(channels.flatMap((channel) => linkGroupOf(state, channel)))];
      steps.together(() => {
        for (const channel of released) {
          if (channelOf(state, channel).linkMask !== ownBit(channel)) steps.send({ kind: "linkMask", channel, mask: ownBit(channel) });
        }
      });
      return steps.finish(encodeRequest);
    }
    case "lockUnit":
      if (!PASSWORD.test(action.password)) return fail("field-out-of-range", "the password must be four ASCII characters");
      return ok({ requests: [{ kind: "lock", password: Uint8Array.from(action.password, (c) => c.charCodeAt(0)) }], complete: true, firstStep: 1 });
    default:
      return fail("unsupported-operation", `the DSP 206 has no "${action.kind}"`);
  }
}

/** What a channel copy leaves on the destination (parameters.md, *Link and channel copy*). */
const overwritten = (source: StripRef, target: StripRef): Effect => ({
  kind: "strip-overwritten", target, source, keeps: target.side === "input" ? ["name", "link"] : ["name", "link", "matrix"],
});

export function effectsOfOperation(action: Operation): readonly Effect[] {
  switch (action.kind) {
    case "recall": return [{ kind: "working-state-replaced" }];
    case "store": return [{ kind: "slot-overwritten", slot: action.slot }];
    case "copy": return [overwritten(action.source, action.destination)];
    case "link": {
      const [leader, ...members] = channelsOf(action.side, action.indices) ?? [];
      return leader === undefined ? [] : members.map((member) => overwritten(strip(leader), strip(member)));
    }
    case "lockUnit": return [{ kind: "password-replaced" }, { kind: "password-required", when: "at-power-on" }, { kind: "connection-ends" }];
    default: return [];
  }
}
