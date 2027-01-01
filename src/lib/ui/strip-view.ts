/** What the channel page derives from a strip's chain: its nodes, what acts on it, and its curve. */

import type { BlockPath, BlockValues, CanonicalState } from "../catalogue/index.ts";
import { isNumeric, lowest, type Constraint, type NumericConstraint, type ParamId } from "../catalogue/index.ts";
import { clampAgcThreshold } from "../profiles/tool-rules.ts";
import type { BlockInstance, Slot, Strip } from "../profiles/types.ts";
import { isDynamics } from "./dynamics.ts";
import { bandResponse, filterResponse, graphicResponse, type Response } from "../analysis/response.ts";

/** Blocks every strip shows beside its fader instead of in the chain; coupling has its place on the routing page. */
const BESIDE: ReadonlySet<string> = new Set(["name", "gain", "mute", "polarity", "link"]);
export const chainOf = (strip: Strip): readonly Slot[] => strip.chain.filter((slot) => slot.kind === "alternative" || !BESIDE.has(slot.type));
export const blockOf = (slot: Slot): BlockInstance => (slot.kind === "block" ? slot : slot.block);
export const findBlock = (strip: Strip, type: string): BlockInstance | undefined => strip.chain.map(blockOf).find((block) => block.type === type);

export const constraintsOf = (block: { readonly fields: object }): Readonly<Record<string, Constraint>> => block.fields as Record<string, Constraint>;

/** A wanted value after the block's tool rules. */
export function bent(block: BlockInstance, values: BlockValues, field: string, wanted: number): number {
  const threshold = field === "expThreshold" || field === "holdThreshold" || field === "cmpThreshold" ? field : undefined;
  return threshold !== undefined && block.toolRules?.includes("agcThresholdOrder") ? clampAgcThreshold(values, threshold, wanted) : wanted;
}

/** The blocks of a group that the selector's current value puts into the signal path. */
export function activeMembers(slot: Slot, values: BlockValues): readonly BlockInstance[] {
  if (slot.kind === "block") return [];
  const chosen = String(values[slot.selector]);
  return slot.members.find((member) => member.covers.includes(chosen))?.blocks ?? [];
}

const valuesIn = (view: CanonicalState, prefix: string, id: string): BlockValues => view[`${prefix}.${id}`] ?? {};

function blockActs(block: BlockInstance, values: BlockValues): boolean {
  if (block.bypass !== undefined) return values[block.bypass.field] !== block.bypass.value;
  if (block.type === "feedbackEliminator") return values["active"] === true;
  if (block.type === "delay") return values["time"] !== 0;
  // a gate without a switch is out of the way at its lowest threshold: hardly any signal is that quiet
  if (block.type === "noiseGate") {
    const threshold = constraintsOf(block)["threshold"];
    return threshold === undefined || !isNumeric(threshold) || values["threshold"] !== lowest(threshold);
  }
  return !Object.entries(constraintsOf(block)).some(([field, constraint]) =>
    isNumeric(constraint) && constraint.sentinels?.some((entry) => entry.meaning === "off" && entry.value === values[field]));
}
/** Notches the device has placed go on filtering after the search for new ones is switched off. */
const notchesPlaced = ({ id, items }: BlockInstance, view: CanonicalState, prefix: string): boolean =>
  items?.type === "feedbackNotch" && Array.from({ length: items.count }, (_, n) => valuesIn(view, prefix, `${id}.${n}`)).some(({ inserted }) => inserted === true);

/** Whether the slot changes the signal at all, as far as its own switches say. */
export function acts(slot: Slot, view: CanonicalState, prefix: string): boolean {
  const block = blockOf(slot);
  const values = valuesIn(view, prefix, block.id);
  // a filter's members are its cells and have no switch of their own
  return blockActs(block, values) && (block.type === "filter" || activeMembers(slot, values).every((member) => blockActs(member, valuesIn(view, prefix, member.id)) || notchesPlaced(member, view, prefix)));
}

export interface CurvePart {
  readonly path: BlockPath;
  readonly response: Response;
  /** Draggable point; without `gain` it moves sideways only. */
  readonly handle?: {
    readonly mark: string;
    readonly frequency: number;
    readonly gain?: number;
    readonly q?: number;
    readonly limits: Readonly<Record<string, NumericConstraint>>;
  };
}

const numericOf = (fields: Readonly<Record<string, Constraint>>): Record<string, NumericConstraint> =>
  Object.fromEntries(Object.entries(fields).flatMap(([name, constraint]) => (isNumeric(constraint) ? [[name, constraint]] : [])));

const WITH_GAIN: ReadonlySet<unknown> = new Set(["peak", "low-shelf", "high-shelf"]);

function equalizerParts(block: BlockInstance, view: CanonicalState, prefix: string): CurvePart[] {
  const { items } = block;
  const path = `${prefix}.${block.id}`;
  if (items === undefined || !blockActs(block, view[path] ?? {})) return [];
  const bands = Array.from({ length: items.count }, (_, n) => view[`${path}.${n}`] ?? {});
  if (items.type === "geqBand") {
    const gains = bands.map((band) => (typeof band["gain"] === "number" ? band["gain"] : 0));
    return [{ path, response: graphicResponse(items.centres ?? [], gains) }];
  }
  if (items.type !== "peqBand") return [];
  const limits = numericOf(constraintsOf(items));
  return bands.map((band, n): CurvePart => {
    const { frequency, gain, q, type, bypassed } = band;
    const response = bandResponse(band);
    if (bypassed === true || typeof frequency !== "number") return { path: `${path}.${n}`, response };
    const handle = {
      mark: String(n + 1), frequency, limits,
      ...(WITH_GAIN.has(type) && typeof gain === "number" ? { gain } : {}),
      ...(typeof q === "number" ? { q } : {}),
    };
    return { path: `${path}.${n}`, response, handle };
  });
}

/** Everything in the strip that shapes the frequency response, bypassed parts left out. */
export function curveParts(strip: Strip, view: CanonicalState, prefix: string): CurvePart[] {
  return strip.chain.flatMap((slot): CurvePart[] => {
    const block = blockOf(slot);
    const values = valuesIn(view, prefix, block.id);
    if (block.type === "filter") {
      const path = `${prefix}.${block.id}`;
      const side = block.id === "highPass" ? "high" : "low";
      const { frequency, slope } = values;
      if (slope === undefined || slope === "bypass" || typeof frequency !== "number") return [];
      const cells = [0, 1].map((n) => view[`${path}.${n}`] ?? {});
      return [{ path, response: filterResponse(side, values, cells), handle: { mark: side === "high" ? "HP" : "LP", frequency, limits: numericOf(constraintsOf(block)) } }];
    }
    if (block.type === "eqSelect") return blockActs(block, values) ? activeMembers(slot, values).flatMap((member) => equalizerParts(member, view, prefix)) : [];
    return block.type === "peq" || block.type === "geq" ? equalizerParts(block, view, prefix) : [];
  });
}
export const shapesResponse = (slot: Slot): boolean => ["filter", "eqSelect", "peq", "geq"].includes(blockOf(slot).type);

export const shapesLevel = (slot: Slot): boolean => slot.kind === "block" && isDynamics(slot.type);

/** The routing of an output, shown in line with the blocks of its chain. */
export const ROUTING = "routing";
/**
 * The blocks on screen, in chain order: the latest chosen ones this channel has, filled up with an equalizer
 * and a dynamics block, which are what most channels are opened for.
 */
export function shownBlocks(chain: readonly Slot[], ids: readonly string[], recent: readonly string[], count: number): readonly string[] {
  const first = (...types: readonly string[]): readonly string[] => chain.filter((slot) => types.includes(blockOf(slot).type)).slice(0, 1).map((slot) => blockOf(slot).id);
  const wanted = [...recent, ...first("eqSelect", "peq"), ...first("compressor", "noiseGate"), ...ids].filter((id) => ids.includes(id));
  const chosen = new Set([...new Set(wanted)].slice(0, count));
  return ids.filter((id) => chosen.has(id));
}

/** What to offer where the unit holds a value outside its own range: quiet for a fader, else zero or the nearest to it. */
export function repairValue(parameter: ParamId, constraint: NumericConstraint): number {
  const allowed = constraint.kind === "table" ? constraint.values : [constraint.min, constraint.max];
  const lowest = Math.min(...allowed);
  if (parameter === "gain" || lowest >= 0) return lowest;
  return constraint.kind === "range" ? Math.min(constraint.max, 0) : allowed.reduce((best, value) => (Math.abs(value) < Math.abs(best) ? value : best));
}
