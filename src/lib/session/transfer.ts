/**
 * Settings of one model carried over to another: matched by block type and parameter, snapped to what the
 * target can hold. Nothing similar is guessed; what has no counterpart is named.
 */

import {
  BLOCK_TYPES, highest, isNumeric, lowest, nearest, sameValue, stepped,
  type BlockPath, type BlockTypeId, type BlockValues, type CanonicalState, type NumericConstraint, type ParamId, type Value,
} from "../catalogue/index.ts";
import type { AnyDriver, StripRef } from "../protocol/driver.ts";
import type { DeviceProfile, MatrixSource } from "../profiles/types.ts";
import { describedBlocks, type DescribedBlock } from "../profiles/walk.ts";
import { describe, type SourceDescription } from "./settings-file.ts";

export interface TransferOptions {
  /** Per target strip the source strip it takes from; `undefined`: it stays as it is. */
  readonly inputs: readonly (number | undefined)[];
  readonly outputs: readonly (number | undefined)[];
  /** Strip gains, mutes, makeup and crosspoint levels. Two makers' dB have no common reference. */
  readonly levels: boolean;
  /** Thresholds, and the ratios and switches that mean something only together with them. */
  readonly dynamics: boolean;
}

export type LeftReason =
  /** The target has no such block or parameter. */
  | "no-counterpart"
  /** It has the parameter, but not this option. */
  | "no-option"
  | "read-only"
  /** Used bands beyond the target's number. */
  | "no-free-band"
  /** The target holds one of the two equalizers at a time. */
  | "one-equalizer"
  /** Off at the source, and the target cannot switch it off. */
  | "cannot-switch-off"
  | "routing";

export interface TransferNote {
  readonly strip: StripRef;
  /** The source's block path within its strip: `peq.3`, `highPass`; `routing` for the matrix row. */
  readonly block: string;
  readonly type: BlockTypeId;
  readonly parameter?: ParamId;
  readonly from?: Value;
}
export interface Transfer {
  /** What the target is to be set to; everything not in it stays. */
  readonly state: CanonicalState;
  /** Fields carried over, limited ones included. */
  readonly taken: number;
  /** Beyond the target's range: its end stands in. */
  readonly limited: readonly (TransferNote & { readonly path: BlockPath; readonly field: string; readonly to: Value })[];
  readonly left: readonly (TransferNote & { readonly reason: LeftReason })[];
}

/** Never carried over: coupling, sources, test tone. What sits in `system` belongs to the unit, not to the sound. */
const STAYS: ReadonlySet<BlockTypeId> = new Set<BlockTypeId>(["link", "feedbackNotch"]);
const DYNAMICS: ReadonlySet<BlockTypeId> = new Set<BlockTypeId>(["noiseGate", "agc", "compressor", "limiter"]);
const isLevel = (parameter: ParamId): boolean => ["gain", "mute", "comp.makeup"].includes(parameter);
const isDynamicsPoint = (parameter: ParamId): boolean => parameter.endsWith("threshold") || parameter.endsWith("ratio") || parameter === "gate.bypass" || parameter === "agc.bypass";

const parameterOf = (type: BlockTypeId, field: string): ParamId | undefined => (BLOCK_TYPES[type] as Readonly<Record<string, ParamId>>)[field];
/** Types that make a band work without any gain. */
const WITHOUT_GAIN = /pass/;
const isUsed = ({ type, gain, bypassed }: BlockValues): boolean => bypassed !== true && (WITHOUT_GAIN.test(String(type)) || (typeof gain === "number" && gain !== 0));

type Fitted = { readonly kind: "taken" | "limited"; readonly value: number } | { readonly kind: "left"; readonly reason: LeftReason };
function fitNumber(value: number, constraint: NumericConstraint, off: boolean, isRatio: boolean): Fitted {
  const stop = constraint.sentinels?.find((entry) => entry.meaning === "off")?.value;
  // a ratio of 1:1 is off by its nature, whatever the maker calls it
  if (off && !isRatio) return stop === undefined ? { kind: "left", reason: "cannot-switch-off" } : { kind: "taken", value: stop };
  const [low, high] = [lowest(constraint), highest(constraint)];
  const near = value <= low ? low : value >= high ? high : nearest(constraint, value);
  // a level that happens to land on the target's "off" must not switch it off
  if (near === stop && !isRatio) return { kind: "limited", value: stepped(constraint, near, near === high ? -1 : 1) };
  return { kind: value < low || value > high ? "limited" : "taken", value: near };
}

const inputsOf = (chosen: Value | undefined, sources: readonly MatrixSource[]): readonly number[] =>
  Array.isArray(chosen) ? [...new Set(chosen.flatMap((index: number) => { const from = sources[index]; return from === undefined ? [] : from.kind === "strip" ? [from.input] : from.of; }))].sort((a, b) => a - b) : [];

export function transfer(source: { readonly description: SourceDescription; readonly state: CanonicalState }, target: DeviceProfile, coverage: AnyDriver["coverage"], options: TransferOptions): Transfer {
  const { description, state } = source;
  const own = describe(target);
  const targets = new Map(describedBlocks(target).map((block) => [block.path, block]));
  const result: Record<BlockPath, Record<string, Value>> = {};
  const limited: Transfer["limited"][number][] = [];
  const left: Transfer["left"][number][] = [];
  let taken = 0;

  const put = (path: BlockPath, field: string, value: Value): void => {
    (result[path] ??= {})[field] = value;
    taken += 1;
  };

  /** One block onto one of the same type. `false`: an option it stands on is missing, and nothing was carried over. */
  function carry(strip: StripRef, block: string, from: BlockValues, sourcePath: BlockPath, to: DescribedBlock): boolean {
    const { type } = to;
    const note = (field: string): TransferNote => {
      const parameter = parameterOf(type, field);
      const value = from[field];
      return { strip, block, type, ...(parameter === undefined ? {} : { parameter }), ...(value === undefined ? {} : { from: value }) };
    };
    // a missing shape or slope would leave a frequency without its filter
    for (const [field, value] of Object.entries(from)) {
      const constraint = to.fields[field];
      if (constraint?.kind === "enum" && !constraint.values.includes(String(value))) {
        left.push({ ...note(field), reason: "no-option" });
        return false;
      }
    }
    if (from["bypassed"] === true && to.fields["bypassed"] === undefined) {
      if (options.dynamics || !DYNAMICS.has(type)) left.push({ strip, block, type, reason: "cannot-switch-off" });
      return true;
    }
    for (const [field, value] of Object.entries(from)) {
      const parameter = parameterOf(type, field);
      if (parameter === undefined || (isLevel(parameter) && !options.levels) || (isDynamicsPoint(parameter) && !options.dynamics)) continue;
      const constraint = to.fields[field];
      if (constraint === undefined) {
        // a gain of nothing and an open switch are not missed
        if (value !== 0 && value !== false) left.push({ ...note(field), reason: "no-counterpart" });
      } else if (coverage[to.path]?.[field] !== "write") {
        if (value !== "") left.push({ ...note(field), reason: "read-only" });
      } else if (isNumeric(constraint)) {
        if (typeof value !== "number") continue;
        const off = description.blocks[sourcePath]?.sentinels[field]?.some((entry) => entry.meaning === "off" && entry.value === value) ?? false;
        const fitted = fitNumber(value, constraint, off, parameter.endsWith("ratio"));
        if (fitted.kind === "left") left.push({ ...note(field), reason: fitted.reason });
        else {
          put(to.path, field, fitted.value);
          if (fitted.kind === "limited") limited.push({ ...note(field), path: to.path, field, to: fitted.value });
        }
      } else if (constraint.kind === "text") {
        const text = String(value);
        if (text.trim() === "") continue;
        const short = text.slice(0, constraint.maxLength);
        put(to.path, field, short);
        if (short !== text) limited.push({ ...note(field), path: to.path, field, to: short });
      } else if (typeof value === "boolean" ? constraint.kind === "boolean" : constraint.kind === "enum") {
        put(to.path, field, value);
      }
    }
    return true;
  }

  const bandsBelow = (prefix: string, blocks: Iterable<string>, type: BlockTypeId, typeOf: (path: string) => BlockTypeId | undefined): string[] =>
    [...blocks].filter((path) => path.startsWith(`${prefix}.`) && typeOf(path) === type);

  function parametric(strip: StripRef, from: string, to: string): void {
    const sources = bandsBelow(from, Object.keys(description.blocks), "peqBand", (path) => description.blocks[path]?.type);
    const places = bandsBelow(to, targets.keys(), "peqBand", (path) => targets.get(path)?.type);
    if (sources.length === 0 || places.length === 0) return;
    const values = (path: string): BlockValues => state[path] ?? {};
    // in their places while they fit; otherwise the used ones first
    const used = sources.filter((path) => isUsed(values(path)));
    const packed = sources.length > places.length;
    let next = 0;
    for (const path of packed ? [...used, ...sources.filter((path) => !used.includes(path))] : sources) {
      const place = targets.get(places[next] ?? "");
      const block = path.slice(from.length + 1);
      if (place === undefined) {
        if (used.includes(path)) left.push({ strip, block, type: "peqBand", reason: "no-free-band" });
        continue;
      }
      const missing = left.length;
      const taken = carry(strip, block, values(path), path, place);
      // a band that did nothing is not worth a line
      if (!taken && !used.includes(path)) left.length = missing;
      // where bands are scarce, the next one takes the place
      if (!taken && packed) continue;
      if (!taken) put(place.path, "bypassed", true);
      next += 1;
    }
    // the old bands must not stay in the sum
    for (const place of places.slice(next)) put(place, "bypassed", true);
  }

  function graphic(strip: StripRef, from: string, to: string): void {
    const sources = bandsBelow(from, Object.keys(description.blocks), "geqBand", (path) => description.blocks[path]?.type);
    const places = bandsBelow(to, targets.keys(), "geqBand", (path) => targets.get(path)?.type);
    if (sources.length === 0 || places.length === 0) return;
    const centre = (path: string): number | undefined => description.blocks[path]?.centre;
    for (const path of places) {
      const place = targets.get(path);
      const match = sources.find((candidate) => centre(candidate) !== undefined && centre(candidate) === own.blocks[path]?.centre);
      if (place === undefined) continue;
      if (match === undefined) put(path, "gain", 0);
      else carry(strip, match.slice(from.length + 1), state[match] ?? {}, match, place);
    }
    const centres = new Set(places.map((path) => own.blocks[path]?.centre));
    for (const path of sources) {
      const gain = state[path]?.["gain"];
      if (gain !== 0 && !centres.has(centre(path))) left.push({ strip, block: path.slice(from.length + 1), type: "geqBand", parameter: "geq.band.gain", ...(gain === undefined ? {} : { from: gain }), reason: "no-counterpart" });
    }
  }

  /** Two makers arrange their equalizers differently: one shared slot with a selector, or one after the other. */
  function equalizers(strip: StripRef, from: string, to: string): void {
    const holds = (blocks: Iterable<string>, prefix: string, typeOf: (path: string) => BlockTypeId | undefined, type: "geqBand" | "peqBand"): boolean => bandsBelow(prefix, blocks, type, typeOf).length > 0;
    const sourceType = (path: string): BlockTypeId | undefined => description.blocks[path]?.type;
    const targetType = (path: string): BlockTypeId | undefined => targets.get(path)?.type;
    const sourceHas = { geqBand: holds(Object.keys(description.blocks), from, sourceType, "geqBand"), peqBand: holds(Object.keys(description.blocks), from, sourceType, "peqBand") };
    if (!sourceHas.geqBand && !sourceHas.peqBand) return;
    const selector = state[`${from}.eq`];
    const running = (kind: "geq" | "peq"): boolean => {
      if (!sourceHas[`${kind}Band`]) return false;
      return selector === undefined ? state[`${from}.${kind}`]?.["bypassed"] !== true : selector["bypassed"] !== true && selector["mode"] === (kind === "geq" ? "graphic" : "parametric");
    };
    const shapes = (kind: "geq" | "peq"): boolean => running(kind) && bandsBelow(from, Object.keys(description.blocks), `${kind}Band`, sourceType).some((path) => isUsed(state[path] ?? {}));

    if (targets.has(`${to}.eq`)) {
      const both = shapes("geq") && shapes("peq");
      const chosen = shapes("peq") ? "peq" : shapes("geq") ? "geq" : selector?.["mode"] === "graphic" ? "geq" : "peq";
      if (both) left.push({ strip, block: "geq", type: "geq", reason: "one-equalizer" });
      if (chosen === "peq") parametric(strip, from, to);
      else graphic(strip, from, to);
      put(`${to}.eq`, "mode", chosen === "peq" ? "parametric" : "graphic");
      put(`${to}.eq`, "bypassed", !running(chosen));
      return;
    }
    for (const [kind, copy] of [["geq", graphic], ["peq", parametric]] as const) {
      const there = holds(targets.keys(), to, targetType, `${kind}Band`);
      if (there && sourceHas[`${kind}Band`]) {
        copy(strip, from, to);
        if (targets.has(`${to}.${kind}`)) put(`${to}.${kind}`, "bypassed", !running(kind));
      } else if (shapes(kind)) {
        left.push({ strip, block: kind, type: kind, reason: "no-counterpart" });
      } else if (there && targets.has(`${to}.${kind}`)) {
        // the source has none, so the target's must not colour the sound
        put(`${to}.${kind}`, "bypassed", true);
      }
    }
  }

  const EQUALIZER: ReadonlySet<BlockTypeId> = new Set<BlockTypeId>(["eqSelect", "geq", "geqBand", "peq", "peqBand"]);
  function carryStrip(strip: StripRef, index: number): void {
    const side = strip.side === "input" ? "in" : "out";
    const [from, to] = [`${side}.${index}`, `${side}.${strip.index}`];
    const refused = new Set<string>();
    for (const [path, { type }] of Object.entries(description.blocks)) {
      if (!path.startsWith(`${from}.`) || STAYS.has(type) || EQUALIZER.has(type)) continue;
      const block = path.slice(from.length + 1);
      const parent = block.split(".")[0] ?? "";
      // cells belong to a filter; without it, or while it does not use them, they say nothing
      if (type === "filterCell" && (refused.has(parent) || !String(state[`${from}.${parent}`]?.["slope"]).startsWith("custom"))) continue;
      const place = targets.get(`${to}.${block}`);
      const values = state[path] ?? {};
      if (place?.type === type) {
        if (!carry(strip, block, values, path, place)) refused.add(block);
      } else if (values["bypassed"] !== true && type !== "insertSelect" && !(type === "feedbackEliminator" && values["active"] !== true) && Object.keys(values).length > 0) {
        left.push({ strip, block, type, reason: "no-counterpart" });
      }
    }
    equalizers(strip, from, to);
  }

  function route(output: number, index: number): void {
    const strip: StripRef = { side: "output", index: output };
    const row = state[`matrix.${index}`] ?? {};
    const place = targets.get(`matrix.${output}`);
    const chosen = row["sources"];
    if (place === undefined || chosen === undefined) return;
    const refuse = (): void => void left.push({ strip, block: "routing", type: "matrixRow", parameter: "matrix.sources", reason: "routing" });
    if (description.inputs !== own.inputs || description.outputs !== own.outputs) return refuse();
    const wanted = inputsOf(chosen, description.sources).map((input) => options.inputs.indexOf(input));
    if (wanted.includes(-1)) return refuse();
    const key = [...wanted].sort((a, b) => a - b);
    const constraint = place.fields["sources"];
    if (constraint?.kind !== "indices") return refuse();
    if (constraint.exclusivity === "one-hot") {
      const match = own.sources.findIndex((_, n) => sameValue(inputsOf([n], own.sources), key));
      if (match < 0) return refuse();
      put(place.path, "sources", [match]);
    } else {
      const indices = key.map((input) => own.sources.findIndex((entry) => entry.kind === "strip" && entry.input === input));
      if (indices.includes(-1)) return refuse();
      put(place.path, "sources", indices);
    }
    const levels = row["levels"];
    if (!options.levels || !Array.isArray(levels)) return;
    const each = place.fields["levels"];
    if (each?.kind === "each" && isNumeric(each.of) && levels.length === each.count) {
      const { of } = each;
      const ordered = Array.from({ length: each.count }, (_, input) => levels[options.inputs[input] ?? input] as number);
      put(place.path, "levels", ordered.map((level) => nearest(of, level)));
    } else if (levels.some((level) => level !== 0)) {
      left.push({ strip, block: "routing", type: "matrixRow", parameter: "matrix.levels", reason: "no-counterpart" });
    }
  }

  options.inputs.forEach((index, n) => index !== undefined && index < description.inputs && carryStrip({ side: "input", index: n }, index));
  options.outputs.forEach((index, n) => {
    if (index === undefined || index >= description.outputs) return;
    carryStrip({ side: "output", index: n }, index);
    route(n, index);
  });
  return { state: result, taken, limited, left };
}

/** Channel by channel, as far as both have them. */
export function sameChannels(description: SourceDescription, { topology }: DeviceProfile): Pick<TransferOptions, "inputs" | "outputs"> {
  const straight = (there: number, here: number): (number | undefined)[] => Array.from({ length: here }, (_, n) => (n < there ? n : undefined));
  return { inputs: straight(description.inputs, topology.inputs.length), outputs: straight(description.outputs, topology.outputs.length) };
}
