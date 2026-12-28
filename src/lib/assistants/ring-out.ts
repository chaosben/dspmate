/**
 * Rings out a sound system: raises the outputs step by step, listens in front of the unit or in the room, and puts a narrow cut
 * where feedback begins. It only cuts, uses only bands that do nothing, and ends with the outputs where they were.
 *
 * Driven from outside by `tick`, some 25 times a second. It reaches the unit through the session only.
 */

import { highest, isNumeric, lowest, nearest, stepped, type BlockChange, type BlockPath, type BlockValues, type CanonicalState, type Constraint, type NumericConstraint } from "../catalogue/index.ts";
import { levelOf } from "../analysis/level.ts";
import { refined, RINGING, RingingDetector, standsOut, toneLevel, type Finding, type Ignored } from "../analysis/ringing.ts";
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
  restlessMs: 1500,
  /** At the wanted level a slow loop gets more time to show. */
  lastListenMs: 4000,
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
  /** A filter has to be wider than the unit's frequency grid is coarse. */
  gridShare: 0.7,
  narrowestQ: 30,
  widestQ: 6,
  widerBy: 0.7,
  /** The audio has stopped when its clock stands still for this long. */
  stalledMs: 600,
  limitedMs: 400,
  loudOverDb: 25,
  loudestDb: -10,
  quietestLoudDb: -30,
} as const;

export type Outcome =
  | "reached" | "bands-used" | "no-help" | "limited" | "range-end"
  | "stopped" | "audio-lost" | "hidden" | "link-lost" | "refused"
  /** A tone kept growing with the outputs below their start level; the inputs are muted now. */
  | "stubborn";

export interface Filter {
  readonly input: number;
  readonly path: BlockPath;
  readonly frequency: number;
  readonly q: number;
  readonly gain: number;
}

export interface RingOutSetup {
  readonly inputs: readonly number[];
  readonly outputs: readonly number[];
  readonly reserveDb: number;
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
  readonly #ceilingDb: number;

  #phase: RingOutState["phase"] = "starting";
  #raise = 0;
  #tone: Tone | undefined;
  #filters: Filter[] = [];
  #ignored: Ignored[] = [];
  #spared = 0;
  #limitBefore: number | undefined;
  #quietAt: number | undefined;
  #outcome: Outcome | undefined;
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
      if (this.#since !== undefined) this.#leave();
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
    const due = (this.#raise >= wanted ? RING_OUT.lastListenMs : RING_OUT.listenMs) + (restless ? RING_OUT.restlessMs : 0);
    if (now - this.#since < due) return;
    this.#quietAt = Math.max(this.#quietAt ?? -Infinity, this.#raise);
    if (this.#raise >= wanted) return this.#finish(wanted < this.#options.reserveDb ? "range-end" : "reached");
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
      if (problem !== undefined) return this.#finish(problem);
    }
    this.#phase = "filtering";
    this.#since = undefined;
    for (const { detector } of this.#ears) detector.reset();
  }

  /** One step more against a frequency on one input: deeper, then wider, or a new band. */
  #cut(input: number, frequency: number, done: Set<number>): "bands-used" | "no-help" | "refused" | undefined {
    const { session, maxFilters } = this.#options;
    const equalizer = equalizerOf(this.#profile, input);
    if (equalizer === undefined) return "refused";
    const mine = this.#filters.filter((filter) => filter.input === input);
    const near = mine.find((filter) => Math.abs(frequency / filter.frequency - 1) < 0.6 / filter.q);
    let next: Filter;
    if (near === undefined) {
      const [path] = freeBands(session.view, equalizer).filter((free) => !mine.some((filter) => filter.path === free));
      if (path === undefined || mine.length >= maxFilters) return "bands-used";
      const at = nearest(equalizer.frequency, frequency);
      const grid = Math.abs(stepped(equalizer.frequency, at, 1) - stepped(equalizer.frequency, at, -1)) / 2 / at;
      const q = nearest(equalizer.q, Math.min(RING_OUT.narrowestQ, RING_OUT.gridShare / Math.max(grid, 1e-6)));
      next = { input, path, frequency: at, q, gain: nearest(equalizer.gain, -RING_OUT.cutDb) };
    } else {
      const deepest = Math.max(RING_OUT.deepestDb, lowest(equalizer.gain));
      if (near.gain > deepest) next = { ...near, gain: nearest(equalizer.gain, Math.max(deepest, near.gain - RING_OUT.cutDb)) };
      else if (near.q > RING_OUT.widestQ) next = { ...near, q: nearest(equalizer.q, near.q * RING_OUT.widerBy) };
      else return "no-help";
    }
    const { path, q, gain } = next;
    const old = session.view;
    if (!this.#change([{ path, values: { type: "peak", frequency: next.frequency, q, gain, ...(equalizer.switched ? { bypassed: false } : {}) } }])) return "refused";
    this.#note(next);
    // coupled inputs have moved along; they need no filter of their own
    for (const other of this.#options.inputs) {
      const twin = path.replace(`in.${input}.`, `in.${other}.`);
      if (other !== input && old[twin] !== undefined && JSON.stringify(old[twin]) !== JSON.stringify(session.view[twin])) {
        this.#note({ ...next, input: other, path: twin });
        done.add(other);
      }
    }
    return undefined;
  }
  #note(filter: Filter): void {
    this.#filters = [...this.#filters.filter(({ path }) => path !== filter.path), filter];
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

  get #wantedDb(): number { return Math.min(this.#options.reserveDb, this.#ceilingDb); }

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
