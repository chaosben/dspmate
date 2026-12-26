/** PHONIC i2600 — device state ⇄ canonical blocks. Laws from scaling.ts, places from state.ts. */

import { POLARITY, affine, at, field, flag, names, nth, oneHot, rows, table, text, whole, type BlockTable, type Lens, type Scale } from "../block-table.ts";
import * as law from "./scaling.ts";
import type { DeviceState, FilterState, InputState, OutputState, PeqBandState } from "./state.ts";

const fineSteps = law.DELAY_COARSE.rawMax + law.DELAY_FINE_MAX * law.DELAY_FINE_MS;
const delay: Scale<{ readonly coarse: number; readonly fine: number }, number> = {
  constraint: { kind: "range", min: 0, max: fineSteps, step: law.DELAY_FINE_MS },
  view: ({ coarse, fine }) => Math.round(law.rawToDelayMs(coarse, fine) * 1e4) / 1e4,
  raw: (value) => law.delayToRaw(value),
};

const PEQ_TYPES = ["peak", "high-shelf", "low-shelf", "high-pass", "low-pass", "all-pass"] as const;
const crossoverQ = affine(law.CROSSOVER_Q);

/** Every scale a profile derives a constraint from. */
export const SCALES = {
  gain: affine(law.OUTPUT_GAIN),
  delay,
  gateThreshold: affine(law.NOISE_GATE_THRESHOLD),
  gateAttack: table(law.NOISE_GATE_ATTACK),
  gateRelease: table(law.NOISE_GATE_RELEASE),
  agcExpThreshold: affine(law.AGC_EXP_THRESHOLD),
  agcExpRatio: rows([1, 2]),
  agcExpTime: table(law.AGC_EXP_TIME, 1000),
  agcHoldThreshold: affine(law.AGC_HOLD_THRESHOLD),
  agcCmpThreshold: affine(law.AGC_CMP_THRESHOLD),
  agcCmpRatio: table(law.AGC_CMP_RATIO),
  agcCmpTime: table(law.AGC_CMP_TIME, 1000),
  eqMode: names(["graphic", "parametric"]),
  eqGain: affine(law.GEQ_BAND_GAIN),
  inputPeqType: names(PEQ_TYPES.slice(0, 3)),
  outputPeqType: names(PEQ_TYPES),
  peqFrequency: affine(law.PEQ_FREQUENCY),
  peqQ: affine(law.PEQ_Q),
  slope: names([
    "bypass", "butterworth-6", "butterworth-12", "linkwitz-riley-12", "bessel-12", "butterworth-18", "butterworth-24",
    "linkwitz-riley-24", "bessel-24", "custom-12", "custom-18", "custom-24",
  ]),
  crossoverFrequency: affine(law.CROSSOVER_FREQUENCY),
  crossoverQ,
  insertMode: names(["feedback-eliminator", "sub-harmonics"]),
  fixedNotches: rows(Array.from({ length: law.FEEDBACK_NOTCH_FIX_MAX + 1 }, (_, n) => n)),
  feedbackType: names(["speech", "low-music", "mid-music", "high-music"]),
  liftAfter: table(law.FEEDBACK_LIFT_AFTER, 1000),
  sensitivity: affine(law.FEEDBACK_SENSITIVITY),
  subHarmonicsMix: affine(law.SUB_HARMONICS_MIX),
  subHarmonicsRange: names(["24-36", "36-56"]),
  compThreshold: affine(law.COMP_THRESHOLD),
  compRatio: affine(law.COMP_RATIO),
  compKnee: affine(law.COMP_KNEE),
  compAttack: table(law.COMP_ATTACK),
  compRelease: affine(law.COMP_RELEASE, 1000),
  compMakeup: affine(law.COMP_MAKEUP),
  limiterThreshold: affine(law.LIMITER_AMP),
  limiterAttack: affine(law.LIMITER_ATTACK),
  limiterRelease: affine(law.LIMITER_RELEASE, 1000),
  /** 0 = input A, 1 = input B, 2 = their sum. */
  matrixSource: oneHot(3),
  outputName: text(6, "ascii", 0x20),
  inputSource: names(["analog", "digital", "pink-noise", "tone"]),
  inputMode: names(["dual-mono", "stereo"]),
  toneFrequency: table(law.TONE_GENERATOR_FREQUENCY),
  toneLevel: affine(law.TONE_GENERATOR_LEVEL),
} as const;

type Fields = BlockTable<DeviceState>[string];
const state = whole<DeviceState>();

function peqBands(prefix: string, bands: Lens<DeviceState, readonly PeqBandState[]>, count: number, type: Scale<number, string>): [string, Fields][] {
  return Array.from({ length: count }, (_, n) => {
    const band = nth(bands, n);
    return [`${prefix}.${n}`, {
      type: field(at(band, "type"), type), frequency: field(at(band, "frequency"), SCALES.peqFrequency), q: field(at(band, "q"), SCALES.peqQ),
      gain: field(at(band, "gain"), SCALES.eqGain), bypassed: field(at(band, "bypassed"), flag),
    }];
  });
}

function inputBlocks(n: 0 | 1): [string, Fields][] {
  const input: Lens<DeviceState, InputState> = {
    get: (s) => s.inputs[n],
    set: (s, value) => ({ ...s, inputs: n === 0 ? [value, s.inputs[1]] : [s.inputs[0], value] }),
  };
  const gate = at(input, "gate");
  const agc = at(input, "agc");
  const eliminator = at(input, "eliminator");
  const sub = at(input, "subHarmonics");
  const p = `in.${n}`;
  return [
    [`${p}.gain`, { gain: field(at(input, "gain"), SCALES.gain) }],
    [`${p}.mute`, { muted: field(at(input, "muted"), flag) }],
    [`${p}.gate`, {
      bypassed: field(at(gate, "bypassed"), flag), threshold: field(at(gate, "threshold"), SCALES.gateThreshold),
      attack: field(at(gate, "attack"), SCALES.gateAttack), release: field(at(gate, "release"), SCALES.gateRelease),
    }],
    [`${p}.agc`, {
      bypassed: field(at(agc, "bypassed"), flag), expThreshold: field(at(agc, "expThreshold"), SCALES.agcExpThreshold),
      expRatio: field(at(agc, "expRatio"), SCALES.agcExpRatio), expTime: field(at(agc, "expTime"), SCALES.agcExpTime),
      holdThreshold: field(at(agc, "holdThreshold"), SCALES.agcHoldThreshold), cmpThreshold: field(at(agc, "cmpThreshold"), SCALES.agcCmpThreshold),
      cmpRatio: field(at(agc, "cmpRatio"), SCALES.agcCmpRatio), cmpTime: field(at(agc, "cmpTime"), SCALES.agcCmpTime),
    }],
    [`${p}.delay`, { time: field(at(input, "delay"), SCALES.delay) }],
    [`${p}.eq`, { mode: field(at(input, "eqMode"), SCALES.eqMode), bypassed: field(at(input, "eqBypassed"), flag) }],
    ...Array.from({ length: 15 }, (_, band): [string, Fields] => [`${p}.geq.${band}`, { gain: field(nth(at(input, "geq"), band), SCALES.eqGain) }]),
    ...peqBands(`${p}.peq`, at(input, "peq"), 7, SCALES.inputPeqType),
    [`${p}.insert`, { mode: field(at(input, "subFbkSelector"), SCALES.insertMode) }],
    [`${p}.feedback`, {
      active: field(at(eliminator, "active"), flag), fixedNotches: field(at(eliminator, "notchFix"), SCALES.fixedNotches),
      type: field(at(eliminator, "type"), SCALES.feedbackType), liveLift: field(at(eliminator, "liveLift"), flag),
      liftAfter: field(at(eliminator, "liftAfter"), SCALES.liftAfter),
    }],
    ...Array.from({ length: 7 }, (_, k): [string, Fields] => [`${p}.feedback.${k}`, {
      frequency: field(at(nth(at(input, "notches"), k), "frequency"), SCALES.peqFrequency, "never"),
      inserted: field({ get: (s) => (input.get(s).activeNotches & (1 << k)) !== 0, set: (s) => s }, flag, "never"),
    }]),
    [`${p}.subHarmonics`, {
      bypassed: field(at(sub, "bypassed"), flag), mix: field(at(sub, "mix"), SCALES.subHarmonicsMix), range: field(at(sub, "filter"), SCALES.subHarmonicsRange),
    }],
  ];
}

function filterBlocks(path: string, filter: Lens<DeviceState, FilterState>): [string, Fields][] {
  return [
    [path, { slope: field(at(filter, "type"), SCALES.slope), frequency: field(at(filter, "frequency1"), SCALES.crossoverFrequency) }],
    [`${path}.0`, { q: field(at(filter, "q1"), crossoverQ) }],
    [`${path}.1`, { frequency: field(at(filter, "frequency2"), SCALES.crossoverFrequency), q: field(at(filter, "q2"), crossoverQ) }],
  ];
}

function outputBlocks(k: number): [string, Fields][] {
  const output: Lens<DeviceState, OutputState> = nth(at(state, "outputs"), k);
  const comp = at(output, "compressor");
  const limiter = at(output, "limiter");
  const p = `out.${k}`;
  return [
    [`matrix.${k}`, { sources: field(at(output, "source"), SCALES.matrixSource) }],
    // written only by a download of the whole working block
    [`${p}.name`, { name: field(at(output, "name"), SCALES.outputName, "whole-device") }],
    [`${p}.gain`, { gain: field(at(output, "gain"), SCALES.gain) }],
    [`${p}.mute`, { muted: field(at(output, "muted"), flag) }],
    [`${p}.polarity`, { polarity: field(at(output, "inverted"), POLARITY) }],
    ...filterBlocks(`${p}.highPass`, at(output, "highPass")),
    ...filterBlocks(`${p}.lowPass`, at(output, "lowPass")),
    [`${p}.peq`, { bypassed: field(at(output, "eqBypassed"), flag) }],
    ...peqBands(`${p}.peq`, at(output, "peq"), 4, SCALES.outputPeqType),
    [`${p}.delay`, { time: field(at(output, "delay"), SCALES.delay) }],
    [`${p}.compressor`, {
      threshold: field(at(comp, "threshold"), SCALES.compThreshold), ratio: field(at(comp, "ratio"), SCALES.compRatio),
      kneePercent: field(at(comp, "knee"), SCALES.compKnee), attack: field(at(comp, "attack"), SCALES.compAttack),
      release: field(at(comp, "release"), SCALES.compRelease), makeup: field(at(output, "makeup"), SCALES.compMakeup),
    }],
    [`${p}.limiter`, {
      threshold: field(at(limiter, "amplitude"), SCALES.limiterThreshold), attack: field(at(limiter, "attack"), SCALES.limiterAttack),
      release: field(at(limiter, "release"), SCALES.limiterRelease),
    }],
  ];
}

const tone = at(state, "toneGenerator");
const sensitivity = at(state, "sensitivity");
const sensitivityOf = (n: 0 | 1 | 2 | 3) => field(at(sensitivity, n), SCALES.sensitivity);
/** The tool writes the source on input A's record only, and the device acts on that one for both inputs. */
const source: Lens<DeviceState, number> = {
  get: (s) => s.inputs[0].source,
  set: (s, value) => ({ ...s, inputs: [{ ...s.inputs[0], source: value }, s.inputs[1]] }),
};

export const BLOCKS: BlockTable<DeviceState> = Object.fromEntries([
  ...inputBlocks(0),
  ...inputBlocks(1),
  ...Array.from({ length: 6 }, (_, k) => outputBlocks(k)).flat(),
  ["system.source", { source: field(source, SCALES.inputSource) }],
  ["system.inputMode", { mode: field(at(state, "inputMode"), SCALES.inputMode) }],
  ["system.generator", { frequency: field(at(tone, "frequency"), SCALES.toneFrequency), level: field(at(tone, "level"), SCALES.toneLevel) }],
  ["system.sensitivity", { speech: sensitivityOf(0), lowMusic: sensitivityOf(1), midMusic: sensitivityOf(2), highMusic: sensitivityOf(3) }],
]);
