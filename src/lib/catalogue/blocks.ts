/**
 * Block types and the canonical state: a flat map from block path to the block's values.
 * The unit is the block; a band or a filter cell is a block of its own below its parent.
 *
 * Paths: `in.0.gain`, `out.2.peq`, `out.2.peq.3` (fourth band), `matrix.4` (fifth destination),
 * `system.generator`. Indices are 0-based everywhere below the UI.
 */

import type { ParamId } from "./parameters.ts";

export const BLOCK_TYPES = {
  name: { name: "channel.name" },
  gain: { gain: "gain" },
  mute: { muted: "mute" },
  polarity: { polarity: "polarity" },
  delay: { time: "delay.time" },
  noiseGate: { bypassed: "gate.bypass", threshold: "gate.threshold", attack: "gate.attack", hold: "gate.hold", release: "gate.release" },
  agc: {
    bypassed: "agc.bypass", expThreshold: "agc.expansion.threshold", expRatio: "agc.expansion.ratio", expTime: "agc.expansion.time",
    holdThreshold: "agc.hold.threshold", cmpThreshold: "agc.compression.threshold", cmpRatio: "agc.compression.ratio",
    cmpTime: "agc.compression.time",
  },
  /** The slot a graphic and a parametric equalizer share. */
  eqSelect: { mode: "eq.mode", bypassed: "eq.bypass" },
  geq: { bypassed: "geq.bypass" },
  geqBand: { gain: "geq.band.gain" },
  peq: { bypassed: "eq.bypass" },
  peqBand: { type: "peq.band.type", frequency: "peq.band.frequency", q: "peq.band.q", gain: "peq.band.gain", bypassed: "peq.band.bypass" },
  /** A high-pass or a low-pass; two of them make a crossover. */
  filter: { slope: "filter.slope", frequency: "filter.frequency" },
  filterCell: { frequency: "filter.cell.frequency", q: "filter.cell.q" },
  compressor: {
    threshold: "comp.threshold", ratio: "comp.ratio", kneePercent: "comp.knee.percent", kneeWidth: "comp.knee.width",
    attack: "comp.attack", release: "comp.release", makeup: "comp.makeup",
  },
  limiter: { threshold: "limiter.threshold", attack: "limiter.attack", release: "limiter.release" },
  insertSelect: { mode: "insert.mode" },
  feedbackEliminator: {
    active: "feedback.active", fixedNotches: "feedback.fixedNotches", type: "feedback.type", liveLift: "feedback.liveLift",
    liftAfter: "feedback.liftAfter",
  },
  feedbackNotch: { frequency: "feedback.notch.frequency", inserted: "feedback.notch.inserted" },
  feedbackSensitivity: {
    speech: "feedback.sensitivity.speech", lowMusic: "feedback.sensitivity.lowMusic", midMusic: "feedback.sensitivity.midMusic",
    highMusic: "feedback.sensitivity.highMusic",
  },
  subHarmonics: { bypassed: "subharmonics.bypass", mix: "subharmonics.mix", range: "subharmonics.range" },
  matrixRow: { sources: "matrix.sources", levels: "matrix.levels" },
  link: { members: "link.members" },
  inputSource: { source: "input.source" },
  inputMode: { mode: "input.mode" },
  generator: { frequency: "generator.frequency", level: "generator.level" },
  display: { delayUnit: "display.delayUnit" },
} as const satisfies Record<string, Readonly<Record<string, ParamId>>>;

export type BlockTypeId = keyof typeof BLOCK_TYPES;
export type FieldOf<T extends BlockTypeId> = keyof (typeof BLOCK_TYPES)[T] & string;

export type BlockPath = string;
export type Value = number | boolean | string | readonly number[];
/** A field is absent when the device holds a value whose meaning is not known. */
export type BlockValues = Readonly<Record<string, Value>>;
/** The whole device in canonical units. */
export type CanonicalState = Readonly<Record<BlockPath, BlockValues>>;
/** An edit: the named fields of one block; the others stay. */
export interface BlockChange {
  readonly path: BlockPath;
  readonly values: BlockValues;
}

export const sameValue = (a: Value | undefined, b: Value | undefined): boolean =>
  Array.isArray(a) && Array.isArray(b) ? a.length === b.length && a.every((entry, n) => entry === b[n]) : a === b;

/** The fields of `after` that differ from `before` — what an undo or a file load has to write. */
export function differences(before: CanonicalState, after: CanonicalState): BlockChange[] {
  return Object.entries(after).flatMap(([path, values]) => {
    const old = before[path] ?? {};
    const changed = Object.entries(values).filter(([field, value]) => !sameValue(old[field], value));
    return changed.length === 0 ? [] : [{ path, values: Object.fromEntries(changed) }];
  });
}
