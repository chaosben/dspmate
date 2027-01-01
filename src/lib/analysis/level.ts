/**
 * Level and steadiness of an audio signal — pure functions over samples (no bytes, no devices).
 */

export interface Reading {
  readonly rmsDb: number;
  readonly peakDb: number;
  /** Strongest spectral line, or `undefined` in silence. */
  readonly frequencyHz: number | undefined;
}

const toDb = (amplitude: number): number => 20 * Math.log10(amplitude);

/** RMS and peak in dB relative to digital full scale (a full-scale sine reads −3.0 dB RMS). */
export function levelOf(samples: Float32Array): { rmsDb: number; peakDb: number } {
  let sum = 0;
  let peak = 0;
  for (const sample of samples) {
    sum += sample * sample;
    peak = Math.max(peak, Math.abs(sample));
  }
  return { rmsDb: toDb(Math.sqrt(sum / samples.length)), peakDb: toDb(peak) };
}

/**
 * Frequency of the strongest line in a dB spectrum whose bins run from 0 to half the sample rate,
 * interpolated between bins with a parabola through the three highest points.
 */
export function strongestFrequency(spectrumDb: Float32Array, sampleRate: number, floorDb = -90): number | undefined {
  // below the audible range a DC offset would win, so the search starts at 20 Hz
  const first = Math.max(1, Math.ceil((20 * 2 * spectrumDb.length) / sampleRate));
  let top = -1;
  for (let bin = first; bin < spectrumDb.length - 1; bin += 1) {
    if (top < 0 || (spectrumDb[bin] ?? -Infinity) > (spectrumDb[top] ?? -Infinity)) top = bin;
  }
  const at = spectrumDb[top] ?? -Infinity;
  if (!(at > floorDb)) return undefined;
  const left = spectrumDb[top - 1] ?? at;
  const right = spectrumDb[top + 1] ?? at;
  const curvature = left - 2 * at + right;
  // the parabola only holds around a real peak, never on a slope at the edge of the range
  const isPeak = at >= left && at >= right && Number.isFinite(curvature) && curvature < 0;
  const shift = isPeak ? (0.5 * (left - right)) / curvature : 0;
  return ((top + shift) * sampleRate) / (2 * spectrumDb.length);
}

/** Whether an input is set to a level one can work with: peaks above the first clip, below the second it drowns in noise. */
export const GAIN_LIMITS = { clipDb: -0.5, quietDb: -60 } as const;
export type GainVerdict = "fits" | "too-quiet" | "clipped";

/** Judges the readings of the last few seconds: one clipped moment counts, and so does one that was loud enough. */
export function judgeGain(readings: readonly { readonly rmsDb: number; readonly peakDb: number }[]): GainVerdict {
  if (readings.some(({ peakDb }) => peakDb > GAIN_LIMITS.clipDb)) return "clipped";
  return readings.some(({ rmsDb }) => rmsDb > GAIN_LIMITS.quietDb) ? "fits" : "too-quiet";
}

/** Chosen with one room and one microphone: silence there swung by 3 dB, 15 dB below the limit. */
export const QUIET_LIMITS = { loudDb: -55, swingDb: 6 } as const;

/** Whether nobody speaks and nothing plays, by the readings of the last few seconds. One short noise does not count. */
export function isQuiet(readings: readonly { readonly rmsDb: number }[]): boolean {
  const levels = readings.map(({ rmsDb }) => Math.max(rmsDb, -100)).toSorted((a, b) => a - b);
  const at = (share: number): number => levels[Math.floor(share * (levels.length - 1))] ?? -100;
  return at(0.5) < QUIET_LIMITS.loudDb && at(0.9) - at(0.1) < QUIET_LIMITS.swingDb;
}

export type SteadyVerdict = "steady" | "level-changes" | "frequency-changes" | "too-quiet" | "clipped";

export interface Steadiness {
  readonly verdict: SteadyVerdict;
  readonly lowestDb: number;
  readonly highestDb: number;
  /** Mean of the last quarter minus mean of the first: a gain control or noise filter shows up here. */
  readonly driftDb: number;
  readonly frequencyHz: number | undefined;
}

/** Test limits for a steady tone: chosen for this check, not measured on any device. */
export const STEADY_LIMITS = { spreadDb: 1, driftDb: 0.5, frequencyRatio: 0.005, quietDb: -60, clipDb: -0.1 } as const;

/**
 * Judges readings taken while a **constant tone** is fed in. Automatic gain control and noise suppression
 * change such a tone within seconds — suppression removes it, because to it a steady tone is noise.
 */
export function judgeSteadiness(readings: readonly Reading[]): Steadiness {
  if (readings.length < 8) throw new RangeError(`steadiness needs at least 8 readings, got ${readings.length}`);
  const levels = readings.map((reading) => reading.rmsDb);
  const mean = (values: readonly number[]): number => values.reduce((sum, value) => sum + value, 0) / values.length;
  const quarter = Math.floor(levels.length / 4);
  const lowestDb = Math.min(...levels);
  const highestDb = Math.max(...levels);
  const driftDb = mean(levels.slice(-quarter)) - mean(levels.slice(0, quarter));
  const frequencies = readings.map((reading) => reading.frequencyHz).filter((hz) => hz !== undefined);
  const sorted = frequencies.toSorted((a, b) => a - b);
  const frequencyHz = sorted[Math.floor(sorted.length / 2)];

  const verdict = ((): SteadyVerdict => {
    if (readings.some((reading) => reading.peakDb > STEADY_LIMITS.clipDb)) return "clipped";
    if (highestDb < STEADY_LIMITS.quietDb || frequencyHz === undefined) return "too-quiet";
    if (highestDb - lowestDb > STEADY_LIMITS.spreadDb || Math.abs(driftDb) > STEADY_LIMITS.driftDb) return "level-changes";
    const off = frequencies.some((hz) => Math.abs(hz / frequencyHz - 1) > STEADY_LIMITS.frequencyRatio);
    return off || frequencies.length < readings.length ? "frequency-changes" : "steady";
  })();
  return { verdict, lowestDb, highestDb, driftDb, frequencyHz };
}

export interface PathCheck {
  readonly verdict: "unchanged" | "altered" | "too-quiet" | "clipped";
  readonly loudDb: number;
  readonly quietDb: number;
  /** Highest minus lowest level within the loud recording. */
  readonly spreadDb: number;
}

/** Limits chosen for this check: far above what a converter does, far below what a gain control does. */
export const PATH_LIMITS = { spreadDb: 0.2, stepErrorDb: 0.2, quietDb: -60, clipDb: -0.1 } as const;

/**
 * Judges two recordings of the same tone, the second played `stepDb` lower. A path that leaves the signal alone
 * keeps the first level steady and passes the step on exactly.
 */
export function judgePath(loud: Float32Array, quiet: Float32Array, sampleRate: number, stepDb: number): PathCheck {
  const window = Math.floor(sampleRate / 5);
  const levels: number[] = [];
  for (let at = 0; at + window <= loud.length; at += window) levels.push(levelOf(loud.subarray(at, at + window)).rmsDb);
  if (levels.length < 2) throw new RangeError("the recording is too short");
  const { rmsDb: loudDb, peakDb } = levelOf(loud);
  const quietDb = levelOf(quiet).rmsDb;
  const spreadDb = Math.max(...levels) - Math.min(...levels);
  const verdict = ((): PathCheck["verdict"] => {
    if (peakDb > PATH_LIMITS.clipDb) return "clipped";
    if (!(quietDb > PATH_LIMITS.quietDb)) return "too-quiet";
    return spreadDb <= PATH_LIMITS.spreadDb && Math.abs(loudDb - quietDb - stepDb) <= PATH_LIMITS.stepErrorDb ? "unchanged" : "altered";
  })();
  return { verdict, loudDb, quietDb, spreadDb };
}
