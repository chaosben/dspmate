/** t.racks DSP 206 — device state ⇄ canonical blocks. Laws from scaling.ts, places from state.ts. */

import { POLARITY, affine, at, field, flag, indices, names, nth, rows, table, text, whole, type BlockTable, type Lens, type Scale } from "../block-table.ts";
import * as law from "./scaling.ts";
import type { DeviceState, FilterState, InputState, OutputState, PeqBandState } from "./state.ts";

const rawRows = (max: number, value: (raw: number) => number): number[] => Array.from({ length: max + 1 }, (_, raw) => value(raw));
const crosspoint = rows(rawRows(law.CROSSPOINT_RAW_MAX, (raw) => law.gainDb(raw, law.CROSSPOINT_RAW_MAX)));

/** Every scale a profile derives a constraint from. */
export const SCALES = {
  name: text(8, "windows-1252", 0),
  /** Not a range: 0.5 dB steps below −20 dB, 0.1 dB above. */
  gain: rows(rawRows(law.GAIN_RAW_MAX, (raw) => law.gainDb(raw))),
  crosspoint,
  levels: {
    constraint: { kind: "each", count: 2, of: crosspoint.constraint },
    view: (raw) => raw.map((level) => crosspoint.view(level) ?? Number.NaN),
    raw(value) {
      if (!Array.isArray(value) || value.length !== 2) throw new RangeError("one level per source is needed");
      return [crosspoint.raw(value[0]), crosspoint.raw(value[1])];
    },
  } satisfies Scale<readonly [number, number], readonly number[]>,
  sources: indices(2),
  delay: affine(law.DELAY),
  frequency: rows(rawRows(law.FREQUENCY_INDEX_MAX, law.displayedHz)),
  slope: names([
    "bypass", "butterworth-6", "bessel-6", "butterworth-12", "bessel-12", "linkwitz-riley-12", "butterworth-18", "bessel-18",
    "butterworth-24", "bessel-24", "linkwitz-riley-24", "butterworth-30", "bessel-30", "butterworth-36", "bessel-36",
    "linkwitz-riley-36", "butterworth-42", "bessel-42", "butterworth-48", "bessel-48", "linkwitz-riley-48",
  ]),
  eqGain: affine(law.EQ_GAIN),
  peqQ: rows(law.PEQ_Q_VALUES),
  peqType: names(["peak", "low-shelf", "high-shelf", "low-pass-6", "low-pass-12", "high-pass-6", "high-pass-12", "all-pass-1", "all-pass-2"]),
  gateThreshold: affine(law.GATE_THRESHOLD),
  dynamicsThreshold: affine(law.DYNAMICS_THRESHOLD),
  attack: affine(law.ATTACK),
  hold: affine(law.HOLD),
  release: affine(law.RELEASE),
  knee: affine(law.KNEE),
  ratio: table(law.COMPRESSOR_RATIO),
  inputSource: names(["analog", "pink-noise", "white-noise", "tone"]),
  toneFrequency: rows(law.THIRD_OCTAVE_HZ),
  delayUnit: names(law.DELAY_UNITS),
} as const;

type Fields = BlockTable<DeviceState>[string];
const state = whole<DeviceState>();

function common<C extends InputState | OutputState>(p: string, channel: Lens<DeviceState, C>, bands: number, linkable: number): [string, Fields][] {
  const lens = channel as unknown as Lens<DeviceState, InputState>;
  const filter = (path: string, at_: Lens<DeviceState, FilterState>): [string, Fields] =>
    [path, { slope: field(at(at_, "type"), SCALES.slope), frequency: field(at(at_, "index"), SCALES.frequency) }];
  const peq: Lens<DeviceState, readonly PeqBandState[]> = at(lens, "peq");
  return [
    [`${p}.name`, { name: field(at(lens, "name"), SCALES.name) }],
    [`${p}.gain`, { gain: field(at(lens, "gain"), SCALES.gain) }],
    [`${p}.mute`, { muted: field(at(lens, "muted"), flag) }],
    [`${p}.polarity`, { polarity: field(at(lens, "inverted"), POLARITY) }],
    [`${p}.delay`, { time: field(at(lens, "delay"), SCALES.delay) }],
    filter(`${p}.highPass`, at(lens, "highPass")),
    filter(`${p}.lowPass`, at(lens, "lowPass")),
    [`${p}.peq`, { bypassed: field(at(lens, "eqBypassed"), flag) }],
    ...Array.from({ length: bands }, (_, n): [string, Fields] => {
      const band = nth(peq, n);
      return [`${p}.peq.${n}`, {
        type: field(at(band, "type"), SCALES.peqType), frequency: field(at(band, "index"), SCALES.frequency), q: field(at(band, "q"), SCALES.peqQ),
        gain: field(at(band, "gain"), SCALES.eqGain), bypassed: field(at(band, "bypassed"), flag),
      }];
    }),
    [`${p}.link`, { members: field(at(lens, "linkMask"), indices(linkable), "operation") }],
  ];
}

function inputBlocks(n: 0 | 1): [string, Fields][] {
  const input: Lens<DeviceState, InputState> = {
    get: (s) => s.inputs[n],
    set: (s, value) => ({ ...s, inputs: n === 0 ? [value, s.inputs[1]] : [s.inputs[0], value] }),
  };
  const gate = at(input, "gate");
  const p = `in.${n}`;
  return [
    ...common(p, input, 8, 2),
    [`${p}.gate`, {
      threshold: field(at(gate, "threshold"), SCALES.gateThreshold), attack: field(at(gate, "attack"), SCALES.attack),
      hold: field(at(gate, "hold"), SCALES.hold), release: field(at(gate, "release"), SCALES.release),
    }],
    [`${p}.geq`, { bypassed: field(at(input, "geqBypassed"), flag) }],
    ...Array.from({ length: 31 }, (_, band): [string, Fields] => [`${p}.geq.${band}`, { gain: field(nth(at(input, "geq"), band), SCALES.eqGain) }]),
  ];
}

function outputBlocks(k: number): [string, Fields][] {
  const output = nth(at(state, "outputs"), k);
  const comp = at(output, "compressor");
  const limiter = at(output, "limiter");
  const p = `out.${k}`;
  return [
    [`matrix.${k}`, { sources: field(at(output, "sources"), SCALES.sources), levels: field(at(output, "crosspoint"), SCALES.levels) }],
    ...common(p, output, 9, 6),
    [`${p}.compressor`, {
      threshold: field(at(comp, "threshold"), SCALES.dynamicsThreshold), ratio: field(at(comp, "ratio"), SCALES.ratio),
      kneeWidth: field(at(comp, "knee"), SCALES.knee), attack: field(at(comp, "attack"), SCALES.attack), release: field(at(comp, "release"), SCALES.release),
    }],
    [`${p}.limiter`, {
      threshold: field(at(limiter, "threshold"), SCALES.dynamicsThreshold), attack: field(at(limiter, "attack"), SCALES.attack),
      release: field(at(limiter, "release"), SCALES.release),
    }],
  ];
}

const tone = at(state, "testTone");

export const BLOCKS: BlockTable<DeviceState> = Object.fromEntries([
  ...inputBlocks(0),
  ...inputBlocks(1),
  ...Array.from({ length: 6 }, (_, k) => outputBlocks(k)).flat(),
  ["system.source", { source: field(at(tone, "mode"), SCALES.inputSource) }],
  ["system.generator", { frequency: field(at(tone, "frequency"), SCALES.toneFrequency) }],
  ["system.display", { delayUnit: field(at(state, "delayUnit"), SCALES.delayUnit) }],
]);
