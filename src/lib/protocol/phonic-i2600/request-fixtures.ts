/**
 * For the tests only: requests written in physical values, turned into raw ones by the same laws the driver uses, and
 * `hex`, which sends them through the app's encoder and checks that the decoder gives the request back.
 */

import { expect } from "vitest";
import { formatHex } from "../hex.ts";
import { POLARITY } from "./commands.ts";
import { decodeFrame } from "./frame.ts";
import { decodeRequest, encodeRequest, type Request } from "./requests.ts";
import {
  COMP_ATTACK, COMP_KNEE, COMP_MAKEUP, COMP_RATIO, COMP_RELEASE, COMP_THRESHOLD, CROSSOVER_FREQUENCY, CROSSOVER_Q, FEEDBACK_SENSITIVITY,
  GEQ_BAND_GAIN, INPUT_GAIN, LIMITER_AMP, LIMITER_ATTACK, LIMITER_RELEASE, NOISE_GATE_THRESHOLD, OUTPUT_GAIN, PEQ_BAND_GAIN,
  PEQ_FREQUENCY, PEQ_Q, SUB_HARMONICS_MIX, delayToRaw, physicalToRaw as raw, tableValueToRaw,
} from "./scaling.ts";

export function hex(request: Request): string {
  const bytes = encodeRequest(request);
  const frame = decodeFrame(bytes);
  if (!frame.ok) throw new Error(frame.error.message);
  expect(decodeRequest(frame.value)).toEqual({ ok: true, value: request });
  return formatHex(bytes);
}

export const gain = (channel: number, dB: number, inverted: number = POLARITY.normal): Request =>
  ({ kind: "gain", channel, raw: raw(channel < 2 ? INPUT_GAIN : OUTPUT_GAIN, dB), inverted });
export const mute = (channel: number, on: boolean): Request => ({ kind: "mute", channel, on: Number(on) });
export const delay = (channel: number, ms: number): Request => ({ kind: "delay", channel, ...delayToRaw(ms) });
export const source = (channel: number, value: number): Request => ({ kind: "source", channel, source: value });
export const eqMode = (channel: number, mode: number): Request => ({ kind: "eqMode", channel, mode });
export const eqBypass = (channel: number, mask: number): Request => ({ kind: "eqBypass", channel, mask });

export const geqBand = (channel: number, band: number, dB: number): Request =>
  ({ kind: "eqBand", channel, band, bypassed: 0, type: 0, frequency: 0, q: 0, gain: raw(GEQ_BAND_GAIN, dB) });
export const peqBand = (channel: number, band: number, v: { type: number; frequencyHz: number; q: number; dB: number; bypassed: boolean }): Request =>
  ({ kind: "eqBand", channel, band, bypassed: Number(v.bypassed), type: v.type, frequency: raw(PEQ_FREQUENCY, v.frequencyHz), q: raw(PEQ_Q, v.q), gain: raw(PEQ_BAND_GAIN, v.dB) });

export const compressor = (channel: number, v: { thresholdDbu: number; ratio: number; kneePercent: number; releaseS: number; attackMs: number }): Request => ({
  kind: "compressor", channel, threshold: raw(COMP_THRESHOLD, v.thresholdDbu), ratio: raw(COMP_RATIO, v.ratio), knee: raw(COMP_KNEE, v.kneePercent),
  release: raw(COMP_RELEASE, v.releaseS), attack: tableValueToRaw(COMP_ATTACK, v.attackMs),
});
export const makeup = (channel: number, dB: number): Request => ({ kind: "makeup", channel, raw: raw(COMP_MAKEUP, dB) });
export const limiter = (channel: number, v: { attackMs: number; releaseS: number; amplitudeDb: number }): Request =>
  ({ kind: "limiter", channel, attack: raw(LIMITER_ATTACK, v.attackMs), release: raw(LIMITER_RELEASE, v.releaseS), amplitude: raw(LIMITER_AMP, v.amplitudeDb) });

export const crossover = (channel: number, v: { filter: number; type: number; frequency1Hz: number; q1: number; frequency2Hz: number }): Request => ({
  kind: "crossover", channel, filter: v.filter, type: v.type, frequency1: raw(CROSSOVER_FREQUENCY, v.frequency1Hz), q1: raw(CROSSOVER_Q, v.q1),
  frequency2: raw(CROSSOVER_FREQUENCY, v.frequency2Hz),
});
export const crossoverCellQ = (q: number): Request => ({ kind: "crossoverCellQ", q: raw(CROSSOVER_Q, q) });

export const gate = (channel: number, v: { bypassed: boolean; thresholdDbu: number; releaseRaw: number; attackRaw: number }): Request =>
  ({ kind: "gate", channel, bypassed: Number(v.bypassed), threshold: raw(NOISE_GATE_THRESHOLD, v.thresholdDbu), release: v.releaseRaw, attack: v.attackRaw });
export const agc = (channel: number, group: number, value1: number, value2: number): Request => ({ kind: "agc", channel, group, value1, value2 });

export const subFbkSelector = (channel: number, selector: number): Request => ({ kind: "subFbkSelector", channel, selector });
export const feedbackEliminator = (channel: number, v: { active: boolean; notchFix: number; type: number; liveLift: boolean; liftAfterIndex: number }): Request =>
  ({ kind: "feedbackEliminator", channel, active: Number(v.active), notchFix: v.notchFix, type: v.type, liveLift: Number(v.liveLift), liftAfter: v.liftAfterIndex });
export const clearNotches = (channel: number, scope: number): Request => ({ kind: "clearNotches", channel, scope });
export const sensitivity = (channel: number, v: { speech: number; lowMusic: number; midMusic: number; highMusic: number }): Request => ({
  kind: "sensitivity", channel, speech: raw(FEEDBACK_SENSITIVITY, v.speech), lowMusic: raw(FEEDBACK_SENSITIVITY, v.lowMusic),
  midMusic: raw(FEEDBACK_SENSITIVITY, v.midMusic), highMusic: raw(FEEDBACK_SENSITIVITY, v.highMusic),
});
export const subHarmonics = (channel: number, v: { subparam: number; bypassed: boolean; mixPercent: number; filter: number }): Request =>
  ({ kind: "subHarmonics", channel, group: v.subparam, bypassed: Number(v.bypassed), mix: raw(SUB_HARMONICS_MIX, v.mixPercent), filter: v.filter });

export const read = (address: number, count: number): Request => ({ kind: "read", address, count });
export const writeByte = (address: number, value: number): Request => ({ kind: "writeByte", address, value });
