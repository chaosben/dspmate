/**
 * Tells feedback from everything else that sounds. A loop that begins to ring makes one narrow tone that stays on
 * its frequency and grows by the same number of dB in the same time; voices and instruments do not. What is found
 * here is a suspicion: only the tone dying away when the level is pulled down proves it.
 */

import { peaksOf, type Peak, type Spectrum } from "./spectrum.ts";

/** Chosen with simulated signals; the bench has the last word. Times in ms. */
export const RINGING = {
  lowHz: 60,
  highHz: 16000,
  /** A tone has to be this loud and this far out of its surroundings to be followed. */
  floorDb: -78,
  overDb: 14,
  /** The same tone from one spectrum to the next. */
  sameRatio: 0.012,
  /** A tone may be missing for this long. */
  gapMs: 130,
  /** Growing: at least this long, this much, this fast, and this close to a straight line. */
  growMs: 280,
  growDb: 7,
  growDbPerSecond: 8,
  lineDb: 2,
  /** Growing slowly: a loop with a long way round, such as a digital mixer or a computer in between, just beyond its limit. */
  slowMs: 1600,
  slowDb: 6,
  slowDbPerSecond: 3,
  /** Growing fast: so much that waiting longer costs more than a doubt. */
  fastMs: 110,
  fastDb: 16,
  /** Standing: a loop right at its limit neither grows nor dies away. */
  standMs: 1400,
  standOverDb: 24,
  standDropDb: 3,
  /** Frequency may wander by this share while it is followed: voices do more. */
  wanderRatio: 0.006,
  /** A tone with an overtone or a fundamental closer than this in level belongs to a voice or an instrument. */
  overtoneDb: 28,
  /** Loud: narrow and above the limit. No further questions. */
  loudOverDb: 22,
  loudMs: 80,
} as const;

export interface Finding {
  readonly kind: "growing" | "standing" | "loud";
  readonly frequency: number;
  readonly db: number;
}

interface Track {
  readonly points: { readonly at: number; readonly db: number; readonly frequency: number; readonly over: number }[];
  /** Overtones seen beside it, in spectra. */
  overtones: number;
}

export interface Ignored {
  readonly frequency: number;
  readonly until: number;
}

/** Follows the narrow tones of one signal. Feed it spectra of windows of about 90 ms, some 25 a second. */
export class RingingDetector {
  #tracks: Track[] = [];
  /** Tones above this are pulled down at once. */
  loudDb = -10;

  reset(): void {
    this.#tracks = [];
  }

  /** Something is rising that is not yet a finding. */
  get restless(): boolean {
    return this.#tracks.some(({ points }) => points.length >= 4 && (points.at(-1)?.db ?? 0) - Math.min(...points.map(({ db }) => db)) > RINGING.growDb / 2);
  }

  /** The most urgent finding. `at` in ms. */
  feed(spectrum: Spectrum, at: number, ignored: readonly Ignored[] = []): Finding | undefined {
    const { lowHz, highHz, floorDb, overDb, gapMs } = RINGING;
    const peaks = peaksOf(spectrum, { lowHz, highHz, floorDb, overDb });
    const free = new Set(this.#tracks);
    for (const peak of peaks) {
      const track = [...free].find(({ points }) => sameTone(points.at(-1)?.frequency ?? 0, peak.frequency, spectrum.binHz));
      const point = { at, db: peak.db, frequency: peak.frequency, over: peak.over };
      if (track === undefined) this.#tracks.push({ points: [point], overtones: hasRelative(peak, peaks, spectrum.binHz) ? 1 : 0 });
      else {
        free.delete(track);
        track.points.push(point);
        if (hasRelative(peak, peaks, spectrum.binHz)) track.overtones += 1;
      }
    }
    this.#tracks = this.#tracks.filter(({ points }) => at - (points.at(-1)?.at ?? 0) <= gapMs);
    for (const { points } of this.#tracks) while (points.length > 2 && at - (points[0]?.at ?? at) > 2 * RINGING.standMs) points.shift();

    const findings = this.#tracks.flatMap((track): Finding[] => {
      const last = track.points.at(-1);
      if (last === undefined || last.at !== at || ignored.some((entry) => at < entry.until && sameTone(entry.frequency, last.frequency, 2 * spectrum.binHz))) return [];
      const kind = this.#judged(track, at, spectrum.binHz);
      return kind === undefined ? [] : [{ kind, frequency: median(track.points.slice(-5).map(({ frequency }) => frequency)), db: last.db }];
    });
    return findings.sort((a, b) => b.db - a.db)[0];
  }

  #judged({ points, overtones }: Track, at: number, binHz: number): Finding["kind"] | undefined {
    const { growMs, growDb, growDbPerSecond, lineDb, fastMs, fastDb, slowMs, slowDb, slowDbPerSecond, standMs, standOverDb, standDropDb, wanderRatio, loudOverDb, loudMs } = RINGING;
    const since = (ms: number) => points.filter((point) => at - point.at <= ms);
    const age = at - (points[0]?.at ?? at);
    const last = points.at(-1);
    if (last === undefined) return undefined;
    if (age >= loudMs && since(loudMs).every(({ db, over }) => db > this.loudDb && over > loudOverDb)) return "loud";
    if (overtones > points.length / 3) return undefined;
    const steady = (part: Track["points"]): boolean => {
      const frequencies = part.map(({ frequency }) => frequency);
      return Math.max(...frequencies) - Math.min(...frequencies) <= Math.max(0.6 * binHz, wanderRatio * last.frequency);
    };
    for (const [ms, least, perSecond, count] of [[fastMs, fastDb, growDbPerSecond, 4], [growMs, growDb, growDbPerSecond, 5], [slowMs, slowDb, slowDbPerSecond, 10]] as const) {
      if (age < ms) continue;
      const part = since(ms + 40);
      const { slope, off } = line(part.map((point) => [point.at / 1000, point.db]));
      const grown = last.db - (part[0]?.db ?? last.db);
      if (part.length >= count && grown >= least && slope >= perSecond && off <= lineDb && steady(part)) return "growing";
    }
    if (age >= standMs) {
      const part = since(standMs);
      const levels = part.map(({ db }) => db);
      const half = Math.floor(levels.length / 2);
      const falling = mean(levels.slice(0, half)) - mean(levels.slice(half)) > standDropDb;
      if (part.length >= 10 && !falling && part.every(({ over }) => over > standOverDb) && steady(part)) return "standing";
    }
    return undefined;
  }
}

/** Level of a tone wherever it stands within a few bins; what is left of it after a filter or a lower gain. */
export function toneLevel({ db, binHz }: Spectrum, frequency: number): number {
  const bin = Math.round(frequency / binHz);
  return Math.max(...db.subarray(Math.max(0, bin - 2), bin + 3));
}

/** Whether there is a narrow tone at this frequency, not just some sound. */
export function standsOut(spectrum: Spectrum, frequency: number): boolean {
  const reach = 1.5 * spectrum.binHz;
  return peaksOf(spectrum, { lowHz: frequency - reach, highHz: frequency + reach, floorDb: RINGING.floorDb, overDb: RINGING.overDb }).length > 0;
}

/** Its frequency, read from a longer window than the one it was found in. */
export function refined(spectrum: Spectrum, frequency: number, coarseBinHz: number): number {
  const reach = Math.max(coarseBinHz, frequency * RINGING.sameRatio);
  const [best] = peaksOf(spectrum, { lowHz: frequency - reach, highHz: frequency + reach, floorDb: RINGING.floorDb, overDb: 6 });
  return best?.frequency ?? frequency;
}

const sameTone = (a: number, b: number, binHz: number): boolean => Math.abs(a - b) <= Math.max(binHz, RINGING.sameRatio * a);
const mean = (values: readonly number[]): number => values.reduce((sum, value) => sum + value, 0) / values.length;
const median = (values: readonly number[]): number => values.toSorted((a, b) => a - b)[Math.floor(values.length / 2)] ?? 0;

/** Another tone at a whole multiple or a whole part. */
function hasRelative(peak: Peak, peaks: readonly Peak[], binHz: number): boolean {
  return peaks.some((other) => {
    if (other === peak || other.db < peak.db - RINGING.overtoneDb) return false;
    const ratio = other.frequency > peak.frequency ? other.frequency / peak.frequency : peak.frequency / other.frequency;
    const whole = Math.round(ratio);
    return whole >= 2 && whole <= 5 && Math.abs(ratio - whole) * Math.min(peak.frequency, other.frequency) <= 0.7 * binHz;
  });
}

/** Least squares; `off` is the mean distance from the line. */
function line(points: readonly (readonly [x: number, y: number])[]): { slope: number; off: number } {
  const [mx, my] = [mean(points.map(([x]) => x)), mean(points.map(([, y]) => y))];
  const spread = points.reduce((sum, [x]) => sum + (x - mx) ** 2, 0);
  const slope = spread === 0 ? 0 : points.reduce((sum, [x, y]) => sum + (x - mx) * (y - my), 0) / spread;
  return { slope, off: Math.sqrt(mean(points.map(([x, y]) => (y - my - slope * (x - mx)) ** 2))) };
}
