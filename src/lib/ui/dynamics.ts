/**
 * Level curves of the dynamics blocks — textbook behaviour, computed, not measured on a device, and labelled as
 * such. How far a gate closes and how wide a knee given in per cent is, neither maker says.
 */

import { highest, isNumeric, lowest, nearest, type BlockTypeId, type BlockValues, type Constraint, type NumericConstraint } from "../catalogue/index.ts";

/** Output level for an input level, in dB; −∞ = silent. */
export type Transfer = (input: number) => number;

export interface DynamicsHandle {
  readonly field: string;
  readonly mark: string;
  readonly input: number;
  readonly output: number;
  /** The value the field takes when the point is dragged to this place. */
  readonly at: (input: number, output: number) => number;
}
export interface Dynamics {
  readonly transfer: Transfer;
  /** Ends of both axes in dB. */
  readonly low: number;
  readonly high: number;
  readonly handles: readonly DynamicsHandle[];
}

const DYNAMICS: ReadonlySet<BlockTypeId> = new Set<BlockTypeId>(["noiseGate", "agc", "compressor", "limiter"]);
export const isDynamics = (type: BlockTypeId): boolean => DYNAMICS.has(type);

const UNCHANGED: Transfer = (input) => input;
/** Width a knee of 100 % is drawn with. */
const WIDEST_KNEE_DB = 12;

function compressed(threshold: number, ratio: number, knee: number, makeup: number): Transfer {
  const slope = 1 / ratio - 1;
  return (input) => {
    const over = input - threshold;
    const change = 2 * over <= -knee ? 0 : 2 * over < knee ? (slope * (over + knee / 2) ** 2) / (2 * knee) : slope * over;
    return input + change + makeup;
  };
}

/** The ratios limit how far the gain is turned up or down, up to where the level reaches the threshold (i2600 manual, *AGC*). */
function levelled({ expThreshold, holdThreshold, cmpThreshold, expRatio, cmpRatio }: Readonly<Record<string, number>>): Transfer {
  const [exp = 0, hold = 0, cmp = 0] = [expThreshold, holdThreshold, cmpThreshold];
  const [up, down] = [20 * Math.log10(expRatio ?? 1), 20 * Math.log10(cmpRatio ?? 1)];
  return (input) => {
    if (input >= exp && input < hold) return Math.min(hold, input + up);
    return input > cmp ? Math.max(cmp, input - down) : input;
  };
}

const isOff = (constraint: NumericConstraint | undefined, value: number | undefined): boolean =>
  constraint?.sentinels?.some((entry) => entry.meaning === "off" && entry.value === value) ?? false;

export function dynamicsOf(type: BlockTypeId, fields: Readonly<Record<string, Constraint>>, values: BlockValues): Dynamics | undefined {
  if (!isDynamics(type)) return undefined;
  const limits = Object.fromEntries(Object.entries(fields).flatMap(([name, constraint]) => (isNumeric(constraint) ? [[name, constraint]] : []))) as Readonly<Record<string, NumericConstraint>>;
  const known = Object.fromEntries(Object.entries(values).flatMap(([name, value]) => (typeof value === "number" ? [[name, value]] : []))) as Readonly<Record<string, number>>;
  const thresholds = Object.entries(limits).filter(([name]) => name === "threshold" || name.endsWith("Threshold"));
  const low = Math.max(-90, Math.floor(Math.min(...thresholds.map(([, limit]) => lowest(limit))) / 10) * 10 - 30);
  const high = Math.ceil(Math.max(...thresholds.map(([, limit]) => highest(limit))) / 10) * 10 + (type === "noiseGate" ? 10 : 0);

  const { threshold = 0, ratio = 1, kneePercent = 0, kneeWidth = 0, makeup = 0 } = known;
  const makeupIn: Transfer = (input) => input + makeup;
  const active: Transfer =
    type === "agc" ? levelled(known)
    : type === "noiseGate" ? (input) => (input < threshold ? Number.NEGATIVE_INFINITY : input)
    : type === "limiter" ? (isOff(limits["threshold"], threshold) ? UNCHANGED : compressed(threshold, Number.POSITIVE_INFINITY, 0, 0))
    : isOff(limits["ratio"], ratio) ? makeupIn : compressed(threshold, ratio, kneeWidth + (kneePercent / 100) * WIDEST_KNEE_DB, makeup);
  const transfer = values["bypassed"] === true ? UNCHANGED : active;

  const MARKS: Readonly<Record<string, string>> = { threshold: "T", expThreshold: "E", holdThreshold: "H", cmpThreshold: "C" };
  const handles = thresholds.flatMap(([field, limit]): DynamicsHandle[] => {
    const at = known[field];
    return at === undefined ? [] : [{ field, mark: MARKS[field] ?? "", input: at, output: transfer(at), at: (input) => nearest(limit, input) }];
  });
  const ratioLimit = limits["ratio"];
  // too close to the edge there is no slope left to take hold of
  if (type === "compressor" && ratioLimit !== undefined && high - threshold >= 3) {
    handles.push({
      field: "ratio", mark: "R", input: high, output: transfer(high),
      at: (_input, output) => {
        const share = (output - makeup - threshold) / (high - threshold);
        return share < 0.02 ? highest(ratioLimit) : nearest(ratioLimit, 1 / Math.min(1, share));
      },
    });
  }
  return { transfer, low, high, handles };
}

export interface TimeCourse {
  /** ms from the start of the loud passage to the right edge. */
  readonly total: number;
  /** How long the passage is loud. */
  readonly loud: number;
  /** Share of the effect at a time: 1 = the compressor pulls down fully, or the gate is fully open. */
  readonly effect: (ms: number) => number;
}

/** What attack, hold and release do around one loud passage. `undefined`: the block has no such times. */
export function timeCourse({ attack, hold, release }: BlockValues): TimeCourse | undefined {
  if (typeof attack !== "number" || typeof release !== "number") return undefined;
  const held = typeof hold === "number" ? hold : 0;
  const loud = Math.max(4 * attack, 0.5 * (held + release));
  const total = loud + held + 4 * release;
  const reached = 1 - Math.exp(-loud / attack);
  return {
    total, loud,
    effect: (ms) => (ms < 0 ? 0 : ms <= loud ? 1 - Math.exp(-ms / attack) : ms <= loud + held ? reached : reached * Math.exp(-(ms - loud - held) / release)),
  };
}
