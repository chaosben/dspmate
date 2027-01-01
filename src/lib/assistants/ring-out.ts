/**
 * Rings out a sound system: raises the outputs step by step, listens in front of the unit or in the room, and puts a narrow cut
 * where feedback begins. It only cuts, uses only bands that do nothing, and ends with the outputs where they were.
 *
 * Driven from outside by `tick`, some 25 times a second. It reaches the unit through the session only.
 */

import { highest, isNumeric, lowest, nearest, stepped, type BlockChange, type BlockPath, type BlockValues, type CanonicalState, type Constraint, type NumericConstraint } from "../catalogue/index.ts";
import { bandResponse } from "../analysis/response.ts";
import { levelOf } from "../analysis/level.ts";
import { refined, RINGING, RingingDetector, standsOut, toneLevel, type Finding, type Ignored } from "../analysis/ringing.ts";
import { spares, type Sound } from "../analysis/tone-change.ts";
import { windowLength, type SampleSource } from "../analysis/source.ts";
import { SpectrumAnalyser, type Spectrum } from "../analysis/spectrum.ts";
import type { BlockInstance, DeviceProfile, Items, Slot } from "../profiles/types.ts";
import { describedBlocks } from "../profiles/walk.ts";
import type { DeviceSession } from "../session/device-session.ts";
import type { Listening } from "./signal-path.ts";

export const RING_OUT = {
  owner: "ring-out",
  /** Offered to the user. */
  reserveDb: { default: 6, max: 12 },
  stepDb: 1,
  /** While something is rising already. */
  smallStepDb: 0.5,
  listenMs: 1200,
  /** As long as something keeps rising, at most. */
  restlessMs: 4000,
  /** At the wanted level a slow loop gets more time to show. */
  lastListenMs: 10_000,
  lastRestlessMs: 15_000,
  /** Back from the level at which it rang, and where it goes when that does not help, from the start level. */
  pullDb: 6,
  belowStartDb: -6,
  /** Raised again from this far below. */
  resumeDb: 3,
  decayMs: 1200,
  decayDb: 10,
  /** In the room every sound gets quieter with the outputs. Feedback falls by this much more than they were lowered. */
  beyondDb: 6,
  /** A tone that has outgrown its finding by this while everything was pulled down is out of control. */
  runawayDb: 3,
  ignoreMs: 10_000,
  /** A tone this close in level on another input comes from there as well: a microphone in the middle. */
  sharedDb: 6,
  cutDb: 3,
  deepestDb: -12,
  /** Several filters at one place take no more than this. */
  deepestTogetherDb: -18,
  /** A step smaller than this is not worth a try. */
  leastCutDb: 1,
  /** A filter has to be wider than the unit's frequency grid is coarse. */
  gridShare: 0.7,
  narrowestQ: 30,
  widestQ: 6,
  widerBy: 0.7,
  /** A tone this close to a filter, in octaves, widens it instead of taking a band of its own: while bands are free, and when none is left. */
  joinOctaves: 1 / 12,
  lastJoinOctaves: 1 / 6,
  /** While bands are free it does so only if the sound loses no more than this many times what the lesser band would cost. */
  joinCost: 2.5,
  /** Two readings of one tone. */
  sameShare: 0.012,
  /** The audio has stopped when its clock stands still for this long. */
  stalledMs: 600,
  limitedMs: 400,
  loudOverDb: 25,
  loudestDb: -10,
  quietestLoudDb: -30,
} as const;

export type Outcome =
  /** `tone-limit`: more would change the sound too much. */
  | "reached" | "tone-limit" | "bands-used" | "no-help" | "limited" | "range-end"
  | "stopped" | "audio-lost" | "hidden" | "link-lost" | "refused"
  /** A tone kept growing with the outputs below their start level; the inputs are muted now. */
  | "stubborn";

export interface Filter {
  readonly input: number;
  readonly path: BlockPath;
  readonly frequency: number;
  readonly q: number;
  readonly gain: number;
  /** What it is there for, and how far each has to come down. */
  readonly tones: readonly { readonly frequency: number; readonly db: number }[];
}

/** A known reserve, or as much as the sound allows. */
export type Goal = { readonly kind: "reserve"; readonly db: number } | { readonly kind: "most"; readonly sound: Sound };
export const wantedOf = (goal: Goal): number => (goal.kind === "reserve" ? goal.db : RING_OUT.reserveDb.max);

export interface RingOutSetup {
  readonly inputs: readonly number[];
  readonly outputs: readonly number[];
  readonly goal: Goal;
  /** Per input. */
  readonly maxFilters: number;
}

export interface RingOutState {
  readonly phase: "starting" | "listening" | "pulled" | "below-start" | "filtering" | "returning" | "finished";
  readonly raiseDb: number;
  /** The tone being dealt with. */
  readonly tone: number | undefined;
  readonly filters: readonly Filter[];
  /** Tones that did not come from the loudspeakers. */
  readonly spared: number;
  /** Raise at which it rang before any filter; `undefined`: it has not rung. */
  readonly limitBefore: number | undefined;
  /** Highest raise at which it has stayed quiet with the filters set. */
  readonly quietAt: number | undefined;
  readonly outcome: Outcome | undefined;
}

// --- what the unit offers -------------------------------------------------------------------------

const fieldsOf = (block: { readonly fields: object }): Readonly<Record<string, Constraint>> => block.fields as Readonly<Record<string, Constraint>>;
const numeric = (constraint: Constraint | undefined): NumericConstraint | undefined => (constraint !== undefined && isNumeric(constraint) ? constraint : undefined);
const blocksOf = (slot: Slot): readonly BlockInstance[] => (slot.kind === "block" ? [slot] : [slot.block, ...slot.members.flatMap(({ blocks }) => blocks)]);

interface Equalizer {
  readonly path: BlockPath;
  readonly count: number;
  readonly frequency: NumericConstraint;
  readonly q: NumericConstraint;
  readonly gain: NumericConstraint;
  /** Has a switch per band. */
  readonly switched: boolean;
  /** Settings that put it into the signal path. */
  readonly on: readonly BlockChange[];
}

function equalizerIn(items: Items | undefined, path: BlockPath, on: readonly BlockChange[]): Equalizer | undefined {
  if (items?.type !== "peqBand") return undefined;
  const { type, frequency, q, gain, bypassed } = fieldsOf(items);
  const [f, quality, cut] = [numeric(frequency), numeric(q), numeric(gain)];
  if (f === undefined || quality === undefined || cut === undefined || lowest(cut) >= 0 || type?.kind !== "enum" || !type.values.includes("peak")) return undefined;
  return { path, count: items.count, frequency: f, q: quality, gain: cut, switched: bypassed !== undefined, on };
}

/** The parametric equalizer of an input, wherever its chain keeps it. */
export function equalizerOf({ topology }: DeviceProfile, input: number): Equalizer | undefined {
  const prefix = `in.${input}`;
  for (const slot of topology.inputs[input]?.chain ?? []) {
    if (slot.kind === "block") {
      const path = `${prefix}.${slot.id}`;
      const found = equalizerIn(slot.items, path, slot.bypass === undefined ? [] : [{ path, values: { [slot.bypass.field]: false } }]);
      if (found !== undefined) return found;
      continue;
    }
    for (const { covers, blocks } of slot.members) {
      const values: BlockValues = { [slot.selector]: covers[0] ?? "", ...(slot.block.bypass === undefined ? {} : { [slot.block.bypass.field]: false }) };
      const found = blocks.map((block) => equalizerIn(block.items, `${prefix}.${block.id}`, [{ path: `${prefix}.${slot.block.id}`, values }])).find((entry) => entry !== undefined);
      if (found !== undefined) return found;
    }
  }
  return undefined;
}

const outputGain = ({ topology }: DeviceProfile, output: number): NumericConstraint | undefined => {
  const block = topology.outputs[output]?.chain.flatMap(blocksOf).find(({ type }) => type === "gain");
  return block === undefined ? undefined : numeric(fieldsOf(block)["gain"]);
};

/** Whether a unit of this kind can be rung out at all. */
export const suits = (profile: DeviceProfile): boolean =>
  profile.driver !== undefined && profile.topology.inputs.every((_, n) => equalizerOf(profile, n) !== undefined) && profile.topology.outputs.some((_, n) => outputGain(profile, n) !== undefined);

const valuesAt = (view: CanonicalState, path: BlockPath): BlockValues => view[path] ?? {};
const WITH_GAIN: ReadonlySet<unknown> = new Set(["peak", "low-shelf", "high-shelf"]);
const idle = (band: BlockValues): boolean => band["bypassed"] === true || (WITH_GAIN.has(band["type"]) && band["gain"] === 0);

/** Bands that do nothing now; those that are switched off last, because somebody may want them back. */
export function freeBands(view: CanonicalState, equalizer: Equalizer): BlockPath[] {
  const paths = Array.from({ length: equalizer.count }, (_, n) => `${equalizer.path}.${n}`).filter((path) => idle(valuesAt(view, path)));
  return [...paths.filter((path) => valuesAt(view, path)["bypassed"] !== true), ...paths.filter((path) => valuesAt(view, path)["bypassed"] === true)];
}

/** More than all the distances an equalizer can add up to, in octaves. */
const WRONG_SIDE = 1000;

/**
 * The same filters on the bands where one looks for them: rising in frequency, on the right side of the bands that were in use before,
 * and otherwise near the frequency a free band stood at. `before` is the state without the filters.
 */
export function inOrder(filters: readonly Filter[], before: CanonicalState, equalizer: Equalizer): Filter[] {
  const free = freeBands(before, equalizer);
  const on = free.filter((path) => valuesAt(before, path)["bypassed"] !== true);
  // one that was switched off is taken only when the others do not suffice
  const allowed = new Set(free.slice(0, Math.max(filters.length, on.length)));
  const bands = Array.from({ length: equalizer.count }, (_, n) => `${equalizer.path}.${n}`).map((path) => ({ path, frequency: Number(valuesAt(before, path)["frequency"]) }));
  const fixed = bands.map((band, n) => ({ ...band, n })).filter(({ path }) => !free.includes(path));
  const costOf = (filter: Filter, n: number): number =>
    Math.abs(Math.log2(filter.frequency / (bands[n]?.frequency ?? filter.frequency))) + WRONG_SIDE * fixed.filter((band) => band.n < n !== band.frequency <= filter.frequency).length;
  const place = ([filter, ...rest]: readonly Filter[], from: number): { readonly cost: number; readonly placed: Filter[] } => {
    if (filter === undefined) return { cost: 0, placed: [] };
    let best: { cost: number; placed: Filter[] } = { cost: Infinity, placed: [] };
    for (let n = from; n < bands.length - rest.length; n += 1) {
      const path = bands[n]?.path;
      if (path === undefined || !allowed.has(path)) continue;
      const others = place(rest, n + 1);
      const cost = costOf(filter, n) + others.cost;
      if (cost < best.cost - 1e-9) best = { cost, placed: [{ ...filter, path }, ...others.placed] };
    }
    return best;
  };
  const { placed } = place(filters.toSorted((a, b) => a.frequency - b.frequency), 0);
  return placed.length === filters.length ? placed : [...filters];
}

/** `graphic-off`: a graphic equalizer stops working. `curve-on`: bands begin to work that were set but out of the way. */
export type Consequence = { readonly kind: "graphic-off" | "curve-on" | "eliminator-paused"; readonly input: number };

/** What a run changes besides setting filters. The user has to agree to it. */
export function consequencesOf(profile: DeviceProfile, view: CanonicalState, inputs: readonly number[]): Consequence[] {
  return inputs.flatMap((input): Consequence[] => {
    const equalizer = equalizerOf(profile, input);
    if (equalizer === undefined) return [];
    const missing = equalizer.on.some(({ path, values }) => Object.entries(values).some(([field, value]) => valuesAt(view, path)[field] !== value));
    const curve = missing && freeBands(view, equalizer).length < equalizer.count;
    const others = (profile.topology.inputs[input]?.chain ?? []).flatMap((slot) => {
      if (slot.kind === "block" || !slot.members.some(({ blocks }) => blocks.some(({ id }) => `in.${input}.${id}` === equalizer.path))) return [];
      const group = valuesAt(view, `in.${input}.${slot.block.id}`);
      if (slot.block.bypass !== undefined && group[slot.block.bypass.field] === slot.block.bypass.value) return [];
      return slot.members.filter(({ covers }) => covers.includes(String(group[slot.selector]))).flatMap(({ blocks }) => blocks).filter(({ items }) => items?.type === "geqBand");
    });
    const graphic = others.some(({ id, items }) => Array.from({ length: items?.count ?? 0 }, (_, n) => valuesAt(view, `in.${input}.${id}.${n}`)["gain"]).some((gain) => gain !== 0));
    return [
      ...(graphic ? [{ kind: "graphic-off", input } as const] : []),
      ...(curve ? [{ kind: "curve-on", input } as const] : []),
      ...(eliminatorOf(profile, view, input) === undefined ? [] : [{ kind: "eliminator-paused", input } as const]),
    ];
  });
}

/** The unit's own search for feedback, where it is running. */
function eliminatorOf({ topology }: DeviceProfile, view: CanonicalState, input: number): BlockPath | undefined {
  for (const slot of topology.inputs[input]?.chain ?? []) {
    const block = blocksOf(slot).find(({ type }) => type === "feedbackEliminator");
    if (block === undefined) continue;
    const path = `in.${input}.${block.id}`;
    const selected = slot.kind === "block" || slot.members.some(({ covers, blocks }) => blocks.includes(block) && covers.includes(String(valuesAt(view, `in.${input}.${slot.block.id}`)[slot.selector])));
    if (selected && valuesAt(view, path)["active"] === true) return path;
  }
  return undefined;
}

/** Outputs that can be raised: not muted, not at the end of their range. */
export function raisable(profile: DeviceProfile, view: CanonicalState, output: number): boolean {
  const constraint = outputGain(profile, output);
  const gain = valuesAt(view, `out.${output}.gain`)["gain"];
  return constraint !== undefined && typeof gain === "number" && gain > lowest(constraint) && gain < highest(constraint) && valuesAt(view, `out.${output}.mute`)["muted"] !== true;
}

/** The highest raise all these outputs can follow; those that cannot be raised do not count. */
export function ceilingOf(profile: DeviceProfile, view: CanonicalState, outputs: readonly number[]): number {
  return Math.min(...outputs.flatMap((output) => {
    const [constraint, gain] = [outputGain(profile, output), valuesAt(view, `out.${output}.gain`)["gain"]];
    return constraint === undefined || typeof gain !== "number" || !raisable(profile, view, output) ? [] : [highest(constraint) - gain];
  }));
}

/** What outlasts a run that could not set its outputs back. */
export interface KeptStart {
  readonly model: string;
  /** Unix time in ms. */
  readonly at: number;
  readonly start: Readonly<Record<BlockPath, number>>;
}
/** After that a remembered start level says nothing about the unit any more. */
const STALE_MS = 12 * 60 * 60 * 1000;

/**
 * What brings the outputs back to a stored start level. It only lowers, and only what a run can have raised.
 * `undefined`: the note is about another model.
 */
export function loweringFrom(stored: string, model: string, view: CanonicalState, now: number): readonly BlockChange[] | undefined {
  let kept: { readonly [K in keyof KeptStart]?: unknown } | null;
  try {
    kept = JSON.parse(stored);
  } catch {
    return [];
  }
  if (kept?.model !== model) return undefined;
  if (typeof kept.at !== "number" || now - kept.at > STALE_MS || typeof kept.start !== "object" || kept.start === null) return [];
  return Object.entries(kept.start).flatMap(([path, gain]: [string, unknown]) => {
    const present = valuesAt(view, path)["gain"];
    // a tenth for what the unit's grid adds
    return typeof gain === "number" && typeof present === "number" && present > gain && present <= gain + RING_OUT.reserveDb.max + 0.1 ? [{ path, values: { gain } }] : [];
  });
}

const valuesOf = ({ frequency, q, gain }: Filter, { switched }: Equalizer): BlockValues => ({ type: "peak", frequency, q, gain, ...(switched ? { bypassed: false } : {}) });

const octaves = (a: number, b: number): number => Math.abs(Math.log2(a / b));
const deepestOf = ({ gain }: Equalizer): number => Math.max(RING_OUT.deepestDb, lowest(gain));
type Shape = Pick<Filter, "frequency" | "q" | "gain">;
export const cutAt = ({ frequency, q, gain }: Shape, at: number): number => bandResponse({ type: "peak", frequency, q, gain })(at);

/** What a cut takes from the sound: its area, near enough. */
const lossOf = ({ gain, q }: Shape): number => -gain / q;
/** Whether one band in place of two is worth the band it saves. */
const worthJoining = (joint: Shape, one: Shape, other: Shape): boolean =>
  lossOf(joint) <= Math.max(lossOf(one), lossOf(other)) + RING_OUT.joinCost * Math.min(lossOf(one), lossOf(other));

/** What a tone gets that has no filter near it: as narrow as the unit's frequency grid allows. */
function narrow(frequency: number, equalizer: Equalizer, cutDb: number = RING_OUT.cutDb): Shape {
  const at = nearest(equalizer.frequency, frequency);
  const grid = Math.abs(stepped(equalizer.frequency, at, 1) - stepped(equalizer.frequency, at, -1)) / 2 / at;
  return { frequency: at, q: nearest(equalizer.q, Math.min(RING_OUT.narrowestQ, RING_OUT.gridShare / Math.max(grid, 1e-6))), gain: nearest(equalizer.gain, -cutDb) };
}

/** The one band that brings all these tones down far enough and takes the least of everything else; no narrower than `narrowest`. */
export function joined(tones: Filter["tones"], narrowest: number, equalizer: Equalizer): Shape | undefined {
  const frequencies = tones.map(({ frequency }) => frequency);
  const [low, high] = [Math.min(...frequencies), Math.max(...frequencies)];
  const PLACES = 8;
  const places = [...new Set(Array.from({ length: PLACES + 1 }, (_, n) => nearest(equalizer.frequency, low * (high / low) ** (n / PLACES))))];
  const widths: number[] = [];
  for (let q = narrowest; q >= RING_OUT.widestQ; q *= 0.95) widths.push(nearest(equalizer.q, q));
  // the middle first: it wins where others are as good
  places.sort((a, b) => octaves(a, Math.sqrt(low * high)) - octaves(b, Math.sqrt(low * high)));
  let best: (Shape & { readonly loss: number }) | undefined;
  for (const frequency of places) {
    for (let db = Math.max(deepestOf(equalizer), Math.min(...tones.map((tone) => tone.db))); db >= deepestOf(equalizer); db -= 0.5) {
      const gain = nearest(equalizer.gain, db);
      // what the grid of a unit rounds away
      const q = widths.find((width) => tones.every((tone) => cutAt({ frequency, q: width, gain }, tone.frequency) <= tone.db + 0.2));
      if (q !== undefined && -gain / q < (best?.loss ?? Infinity) - 1e-9) best = { frequency, q, gain, loss: -gain / q };
    }
  }
  return best === undefined ? undefined : { frequency: best.frequency, q: best.q, gain: best.gain };
}

// --- the run --------------------------------------------------------------------------------------

/** Short enough to react, long enough to tell tones apart. */
const FAST_S = 0.085;
const FINE_S = 0.34;

export interface RingOutOptions extends RingOutSetup {
  readonly session: DeviceSession;
  readonly source: SampleSource;
  readonly listening: Listening;
  /** Milliseconds. */
  readonly now?: () => number;
  /** Told the start gains before the first raise, and `undefined` once the outputs are back. */
  readonly keep?: (start: Readonly<Record<BlockPath, number>> | undefined) => void;
}

/** A finding and where it was made. */
type Heard = Finding & { readonly ear: Ear };

interface Ear {
  /** One in front of the unit, all of them in the room: there nothing tells where a tone came in. */
  readonly inputs: readonly number[];
  readonly channel: number;
  readonly detector: RingingDetector;
  fast: Spectrum;
}
interface Tone {
  frequency: number;
  readonly ears: readonly Ear[];
  readonly raiseDb: number;
  readonly foundDb: number;
  peakDb: number;
}

export class RingOut {
  /** The values the run may touch, as they were. Laid over the unit it undoes the run. */
  readonly before: CanonicalState;

  readonly #options: RingOutOptions;
  readonly #profile: DeviceProfile;
  readonly #now: () => number;
  readonly #gesture = crypto.randomUUID();
  readonly #start: Readonly<Record<BlockPath, number>>;
  readonly #ears: readonly Ear[];
  readonly #fast: SpectrumAnalyser;
  readonly #fine: SpectrumAnalyser;
  readonly #paused: readonly BlockChange[];
  /** The highest raise every output can follow. */
  #ceilingDb: number;
  /** Why the ceiling has come down since. */
  #cappedBy: Outcome | undefined;

  #phase: RingOutState["phase"] = "starting";
  #raise = 0;
  #tone: Tone | undefined;
  #filters: Filter[] = [];
  #ignored: Ignored[] = [];
  #spared = 0;
  #limitBefore: number | undefined;
  #quietAt: number | undefined;
  #outcome: Outcome | undefined;
  #sorted = false;
  /** When the unit had taken everything the phase asked of it. */
  #since: number | undefined;
  #audio = { time: -1, at: 0 };
  #limitedSince: number | undefined;

  /** Begins at once: takes the unit for itself and gets the equalizers ready. */
  constructor(options: RingOutOptions) {
    const { session, source, listening, inputs, outputs, now = () => performance.now() } = options;
    this.#options = options;
    this.#profile = session.profile;
    this.#now = now;
    const { view } = session;
    this.#start = Object.fromEntries(outputs.flatMap((output) => {
      const gain = valuesAt(view, `out.${output}.gain`)["gain"];
      return raisable(session.profile, view, output) && typeof gain === "number" ? [[`out.${output}.gain`, gain]] : [];
    }));
    this.#ceilingDb = ceilingOf(session.profile, view, outputs);
    this.#fast = new SpectrumAnalyser(windowLength(FAST_S, source.sampleRate));
    this.#fine = new SpectrumAnalyser(windowLength(FINE_S, source.sampleRate));
    const ear = (channel: number, of: readonly number[]): Ear => ({ inputs: of, channel, detector: new RingingDetector(), fast: this.#listen(this.#fast, channel) });
    if (listening.at === "room") this.#ears = inputs.length === 0 ? [] : [ear(listening.channel, inputs)];
    else {
      this.#ears = inputs.flatMap((input) => {
        const channel = listening.wiring[input];
        return channel === undefined ? [] : [ear(channel, [input])];
      });
    }
    const touched = [
      ...outputs.map((output) => `out.${output}.gain`),
      ...describedBlocks(session.profile).map(({ path }) => path).filter((path) => /^in\.\d+\./.test(path) && !path.endsWith(".name")),
    ];
    this.before = Object.fromEntries(touched.flatMap((path) => (view[path] === undefined ? [] : [[path, view[path]]])));
    this.#paused = inputs.flatMap((input) => {
      const path = eliminatorOf(session.profile, view, input);
      return path === undefined ? [] : [{ path, values: { active: false } }];
    });
    this.#audio = { time: source.time, at: now() };
    if (this.#ears.length === 0 || Object.keys(this.#start).length === 0) {
      this.#phase = "finished";
      this.#outcome = "refused";
      return;
    }
    options.keep?.(this.#start);
    const taken = session.reserve(describedBlocks(session.profile).map(({ path }) => path), RING_OUT.owner);
    const on = inputs.flatMap((input) => equalizerOf(session.profile, input)?.on ?? []);
    if (!taken.ok || !this.#change([...on, ...this.#paused])) this.#finish("refused");
  }

  get state(): RingOutState {
    return {
      phase: this.#phase, raiseDb: this.#raise, tone: this.#tone?.frequency, filters: this.#filters, spared: this.#spared,
      limitBefore: this.#limitBefore, quietAt: this.#quietAt, outcome: this.#outcome,
    };
  }

  /** Ends the run from outside; the outputs go back to their start level. */
  stop(why: "stopped" | "hidden" = "stopped"): void {
    this.#finish(why);
  }

  tick(): void {
    if (this.#phase === "finished") return;
    const { session, source } = this.#options;
    const now = this.#now();
    if (session.status === "lost" || session.status === "closed") {
      // nothing can be set back any more: `keep` still holds the start gains
      this.#outcome = "link-lost";
      this.#phase = "finished";
      return;
    }
    if (session.pending) this.#since = undefined;
    else this.#since ??= now;
    if (this.#phase === "returning") {
      if (this.#since === undefined) return;
      if (!this.#sorted) {
        this.#sorted = true;
        if (this.#sort()) return;
      }
      if (this.#raise !== 0) this.#setRaise(0);
      else this.#leave();
      return;
    }
    const { time } = source;
    if (time !== this.#audio.time) this.#audio = { time, at: now };
    else if (now - this.#audio.at > RING_OUT.stalledMs) {
      this.#finish("audio-lost");
      return;
    }
    this.#ignored = this.#ignored.filter(({ until }) => until > now);
    const findings = this.#ears.flatMap((ear) => {
      ear.fast = this.#listen(this.#fast, ear.channel);
      const finding = ear.detector.feed(ear.fast, now, this.#ignored);
      return finding === undefined ? [] : [{ ...finding, ear }];
    }).sort((a, b) => b.db - a.db);

    switch (this.#phase) {
      case "starting": return this.#starting(findings[0], now);
      case "listening": return this.#listening(findings[0], now);
      case "filtering":
        if (findings[0] !== undefined) return this.#pull(findings[0]);
        if (this.#since !== undefined) this.#climb((this.#tone?.raiseDb ?? this.#raise) - RING_OUT.resumeDb);
        return;
      default: return this.#watching(now);
    }
  }

  // --- phases -------------------------------------------------------------------------------------

  #starting(finding: Heard | undefined, now: number): void {
    if (finding !== undefined) return this.#pull(finding);
    if (this.#since === undefined || now - this.#since < RING_OUT.listenMs) return;
    for (const { detector, channel } of this.#ears) {
      const { rmsDb } = levelOf(this.#options.source.newest(channel, this.#fine.length));
      detector.loudDb = Math.min(RING_OUT.loudestDb, Math.max(RING_OUT.quietestLoudDb, rmsDb + RING_OUT.loudOverDb));
    }
    this.#quietAt = 0;
    this.#climb(RING_OUT.stepDb);
  }

  #listening(finding: Heard | undefined, now: number): void {
    if (finding !== undefined) return this.#pull(finding);
    const wanted = this.#wantedDb;
    if (this.#since === undefined) return;
    const restless = this.#ears.some(({ detector }) => detector.restless);
    if (this.#limited(now) && !restless) return this.#finish("limited");
    const last = this.#raise >= wanted;
    const due = restless ? (last ? RING_OUT.lastRestlessMs : RING_OUT.restlessMs) : last ? RING_OUT.lastListenMs : RING_OUT.listenMs;
    if (now - this.#since < due) return;
    this.#quietAt = Math.max(this.#quietAt ?? -Infinity, this.#raise);
    if (this.#raise >= wanted) return this.#finish(this.#cappedBy ?? (wanted < wantedOf(this.#options.goal) ? "range-end" : "reached"));
    this.#climb(this.#raise + (restless ? RING_OUT.smallStepDb : RING_OUT.stepDb));
  }

  /** Down at once; whether it was feedback shows in what the tone does then. */
  #pull(finding: Heard): void {
    // speech on another microphone may be just as loud at this frequency; the tone is there only if it stands out
    const levels = this.#ears.filter((ear) => ear === finding.ear || standsOut(ear.fast, finding.frequency)).map((ear) => ({ ear, db: toneLevel(ear.fast, finding.frequency) }));
    const loudest = Math.max(...levels.map(({ db }) => db));
    this.#tone = {
      frequency: finding.frequency, raiseDb: this.#raise, foundDb: loudest, peakDb: loudest,
      ears: levels.filter(({ db }) => db >= loudest - RING_OUT.sharedDb).map(({ ear }) => ear),
    };
    this.#refine(this.#tone);
    const loud = finding.kind === "loud";
    this.#phase = loud ? "below-start" : "pulled";
    this.#setRaise(Math.min(this.#raise - RING_OUT.pullDb, loud ? RING_OUT.belowStartDb : Infinity), true);
  }

  #watching(now: number): void {
    const tone = this.#tone;
    if (tone === undefined) return this.#climb(this.#raise);
    const level = Math.max(...tone.ears.map(({ fast }) => toneLevel(fast, tone.frequency)));
    if (level > tone.peakDb) {
      tone.peakDb = level;
      this.#refine(tone);
    }
    const inRoom = this.#options.listening.at === "room";
    const decay = inRoom ? Math.max(RING_OUT.decayDb, tone.raiseDb - this.#raise + RING_OUT.beyondDb) : RING_OUT.decayDb;
    if (level < Math.max(tone.peakDb - decay, RINGING.floorDb)) {
      // a finding that rests on the first moments of a tone may name it before it has risen far
      if (this.#since !== undefined) this.#filter(tone);
      return;
    }
    if (this.#since === undefined || now - this.#since < RING_OUT.decayMs) return;
    if (this.#phase === "pulled" && this.#raise > RING_OUT.belowStartDb) {
      this.#phase = "below-start";
      this.#setRaise(RING_OUT.belowStartDb, true);
      return;
    }
    const loudest = Math.max(...this.#ears.map(({ detector }) => detector.loudDb));
    if (level > tone.foundDb + RING_OUT.runawayDb && level > Math.min(loudest, tone.foundDb + 2 * RING_OUT.runawayDb)) {
      this.#change(this.#options.inputs.map((input) => ({ path: `in.${input}.mute`, values: { muted: true } })), true);
      return this.#finish("stubborn");
    }
    // a noisy room may hide how far the tone fell; a held note would still stand out
    if (inRoom && !tone.ears.some(({ fast }) => standsOut(fast, tone.frequency))) return this.#filter(tone);
    // it does not come from the loop: somebody plays or holds a note
    this.#spared += 1;
    this.#ignored.push({ frequency: tone.frequency, until: now + RING_OUT.ignoreMs });
    this.#tone = undefined;
    this.#climb(tone.raiseDb - RING_OUT.stepDb);
  }

  #filter(tone: Tone): void {
    if (this.#filters.length === 0) this.#limitBefore = tone.raiseDb;
    // what was quiet up to now has just rung
    if (this.#quietAt !== undefined) this.#quietAt = Math.min(this.#quietAt, tone.raiseDb - RING_OUT.stepDb);
    const done = new Set<number>();
    for (const input of tone.ears.flatMap(({ inputs }) => inputs)) {
      if (done.has(input)) continue;
      const problem = this.#cut(input, tone.frequency, done);
      if (problem === undefined) continue;
      // with no reserve asked for, the level just below is the answer, once it has proved quiet
      if (this.#options.goal.kind === "reserve" || problem === "refused" || tone.raiseDb < RING_OUT.stepDb) return this.#finish(problem);
      this.#cappedBy = problem;
      this.#ceilingDb = tone.raiseDb - RING_OUT.stepDb;
      for (const { detector } of this.#ears) detector.reset();
      return this.#climb(tone.raiseDb - RING_OUT.resumeDb);
    }
    this.#phase = "filtering";
    this.#since = undefined;
    for (const { detector } of this.#ears) detector.reset();
  }

  /** One step more against a frequency on one input: a filter near it deeper or wider, or a new band. */
  #cut(input: number, frequency: number, done: Set<number>): "bands-used" | "no-help" | "tone-limit" | "refused" | undefined {
    const { session, maxFilters, goal } = this.#options;
    const equalizer = equalizerOf(this.#profile, input);
    if (equalizer === undefined) return "refused";
    const mine = this.#filters.filter((filter) => filter.input === input);
    // of several for this tone, the one with the most left to give
    const [known] = mine.filter(({ tones }) => tones.some((tone) => Math.abs(frequency / tone.frequency - 1) < RING_OUT.sameShare)).sort((a, b) => b.gain - a.gain);
    const places = [frequency, ...mine.map((filter) => filter.frequency).filter((at) => octaves(at, frequency) <= RING_OUT.joinOctaves)];
    const together = Math.min(...places.map((at) => mine.reduce((db, filter) => db + cutAt(filter, at), 0)));
    const step = Math.min(RING_OUT.cutDb, together - RING_OUT.deepestTogetherDb);
    if (step < RING_OUT.leastCutDb) return "no-help";
    const [path] = mine.length >= maxFilters ? [] : freeBands(session.view, equalizer).filter((free) => !mine.some((filter) => filter.path === free));
    let next = known === undefined ? this.#widened(mine, frequency, equalizer, path !== undefined) : this.#stronger(known, frequency, equalizer, step);
    // wider costs the sound a lot and brings little where the filter is at its deepest: a second narrow one does more
    if (known !== undefined && next !== undefined && path !== undefined && (next.q < known.q || cutAt(next, frequency) > cutAt(known, frequency) - step / 2)) next = undefined;
    if (next === undefined) {
      if (path === undefined) return known === undefined ? "bands-used" : "no-help";
      const shape = narrow(frequency, equalizer, step);
      next = { input, path, ...shape, tones: [{ frequency, db: shape.gain }] };
    }
    // one that has grown close to another takes its place as well, and has to do what both did together
    const left: BlockPath[] = [];
    const replaced = mine.filter(({ path: old }) => old === next?.path);
    for (const other of mine) {
      if (other.path === next.path || octaves(other.frequency, next.frequency) > RING_OUT.joinOctaves) continue;
      const now = next.tones.map((tone) => ({ ...tone, db: tone.db + cutAt(other, tone.frequency) }));
      const tones: Filter["tones"] = [
        ...now,
        ...other.tones.filter((tone) => !now.some(({ frequency: at }) => Math.abs(tone.frequency / at - 1) < RING_OUT.sameShare))
          .map((tone) => ({ ...tone, db: replaced.reduce((db, filter) => db + cutAt(filter, tone.frequency), tone.db) })),
      ];
      const shape = joined(tones, Math.min(next.q, other.q), equalizer);
      if (shape === undefined || !worthJoining(shape, next, other)) continue;
      next = { ...next, ...shape, tones };
      left.push(other.path);
      replaced.push(other);
    }
    const { path: taken } = next;
    if (goal.kind === "most" && !spares([...mine.filter(({ path }) => path !== taken && !left.includes(path)), next], goal.sound)) return "tone-limit";
    const old = session.view;
    const changes = [{ path: next.path, values: valuesOf(next, equalizer) }, ...left.map((path) => ({ path, values: valuesAt(this.before, path) }))];
    if (!this.#change(changes)) return "refused";
    this.#note(next);
    this.#drop(left);
    // coupled inputs have moved along; they need no filter of their own
    for (const other of this.#options.inputs) {
      const twin = (path: BlockPath): BlockPath => path.replace(`in.${input}.`, `in.${other}.`);
      const there = twin(next.path);
      if (other !== input && old[there] !== undefined && JSON.stringify(old[there]) !== JSON.stringify(session.view[there])) {
        this.#note({ ...next, input: other, path: there });
        this.#drop(left.map(twin));
        done.add(other);
      }
    }
    return undefined;
  }
  /** It rang again at a tone the filter is there for. */
  #stronger(filter: Filter, frequency: number, equalizer: Equalizer, step: number): Filter | undefined {
    const deepest = deepestOf(equalizer);
    // a band for several tones may do more at one of them than that one asked for, and it rang all the same
    const tones = filter.tones.map((tone) =>
      Math.abs(frequency / tone.frequency - 1) < RING_OUT.sameShare ? { ...tone, db: Math.max(deepest, Math.min(tone.db, cutAt(filter, tone.frequency)) - step) } : tone);
    const shape = tones.length > 1 && JSON.stringify(tones) !== JSON.stringify(filter.tones) ? joined(tones, filter.q, equalizer) : undefined;
    if (shape !== undefined && cutAt(shape, frequency) < cutAt(filter, frequency) - 0.2) return { ...filter, ...shape, tones };
    if (filter.gain > deepest) return { ...filter, tones, gain: nearest(equalizer.gain, Math.max(deepest, filter.gain - step)) };
    if (filter.q > RING_OUT.widestQ) return { ...filter, tones, q: nearest(equalizer.q, filter.q * RING_OUT.widerBy) };
    return undefined;
  }
  /** The nearest filter, made to cover this tone too; `undefined`: none is near enough, or a band of its own does less harm. */
  #widened(mine: readonly Filter[], frequency: number, equalizer: Equalizer, free: boolean): Filter | undefined {
    const near = mine.filter((filter) => octaves(filter.frequency, frequency) <= (free ? RING_OUT.joinOctaves : RING_OUT.lastJoinOctaves)).sort((a, b) => octaves(a.frequency, frequency) - octaves(b.frequency, frequency));
    for (const filter of near) {
      // it rang in spite of what the filter does there already
      const db = Math.max(deepestOf(equalizer), cutAt(filter, frequency) - RING_OUT.cutDb);
      const tones = [...filter.tones, { frequency, db }];
      const shape = joined(tones, filter.q, equalizer);
      if (shape !== undefined && (!free || worthJoining(shape, filter, narrow(frequency, equalizer)))) return { ...filter, ...shape, tones };
    }
    return undefined;
  }
  #drop(paths: readonly BlockPath[]): void {
    this.#filters = this.#filters.filter(({ path }) => !paths.includes(path));
  }
  #note(filter: Filter): void {
    this.#filters = [...this.#filters.filter(({ path }) => path !== filter.path), filter];
  }

  /** Moves the filters to the bands where one looks for them; `false`: they are there already. */
  #sort(): boolean {
    const moved = this.#options.inputs.flatMap((input) => {
      const equalizer = equalizerOf(this.#profile, input);
      const old = this.#filters.filter((filter) => filter.input === input);
      if (equalizer === undefined || old.length === 0) return [];
      const filters = inOrder(old, this.before, equalizer);
      const left = old.filter(({ path }) => !filters.some((filter) => filter.path === path));
      const changed = filters.filter(({ path, frequency }) => !old.some((filter) => filter.path === path && filter.frequency === frequency));
      return [{ filters, changes: [
        ...changed.map((filter) => ({ path: filter.path, values: valuesOf(filter, equalizer) })),
        ...left.map(({ path }) => ({ path, values: valuesAt(this.before, path) })),
      ] }];
    });
    const changes = moved.flatMap((entry) => entry.changes);
    if (changes.length === 0) return false;
    // for a moment a cut is missing: where it rang at the start level already, that has to happen further down
    if ((this.#limitBefore ?? Infinity) <= 0) this.#setRaise(RING_OUT.belowStartDb, true);
    if (this.#change(changes)) this.#filters = moved.flatMap(({ filters }) => filters);
    return true;
  }

  #finish(outcome: Outcome): void {
    if (this.#phase === "returning" || this.#phase === "finished") return;
    this.#outcome = outcome;
    this.#phase = "returning";
    this.#tone = undefined;
    this.#setRaise(0, true);
    this.#change(this.#paused.map(({ path }) => ({ path, values: { active: true } })));
  }
  #leave(): void {
    this.#options.session.release(RING_OUT.owner);
    this.#options.keep?.(undefined);
    this.#phase = "finished";
  }

  // --- tools --------------------------------------------------------------------------------------

  get #wantedDb(): number { return Math.min(wantedOf(this.#options.goal), this.#ceilingDb); }

  #climb(raise: number): void {
    this.#phase = "listening";
    this.#tone = undefined;
    this.#limitedSince = undefined;
    this.#setRaise(Math.min(this.#wantedDb, raise));
  }

  #setRaise(raise: number, urgent = false): void {
    this.#raise = raise;
    const changes = Object.entries(this.#start).flatMap(([path, gain]): BlockChange[] => {
      const constraint = outputGain(this.#profile, Number(path.split(".")[1]));
      return constraint === undefined ? [] : [{ path, values: { gain: raise === 0 ? gain : nearest(constraint, gain + raise) } }];
    });
    const done = this.#change(changes, urgent);
    if (!done && this.#phase !== "returning") this.#finish("refused");
  }

  #change(changes: readonly BlockChange[], urgent = false): boolean {
    this.#since = undefined;
    return changes.length === 0 || this.#options.session.change(changes, { owner: RING_OUT.owner, gesture: this.#gesture, urgent }).ok;
  }

  #listen = (analyser: SpectrumAnalyser, channel: number): Spectrum => {
    const { source } = this.#options;
    return analyser.analyse(source.newest(channel, analyser.length), source.sampleRate);
  };
  #refine(tone: Tone): void {
    const best = tone.ears.toSorted((a, b) => toneLevel(b.fast, tone.frequency) - toneLevel(a.fast, tone.frequency))[0];
    if (best !== undefined) tone.frequency = refined(this.#listen(this.#fine, best.channel), tone.frequency, best.fast.binHz);
  }

  /** With a limiter at work the level is no longer what was set. */
  #limited(now: number): boolean {
    const { limiting } = this.#options.session.meters;
    const active = Object.keys(this.#start).some((path) => limiting[Number(path.split(".")[1])] === true);
    if (!active) this.#limitedSince = undefined;
    else this.#limitedSince ??= now;
    return this.#limitedSince !== undefined && now - this.#limitedSince >= RING_OUT.limitedMs;
  }
}
