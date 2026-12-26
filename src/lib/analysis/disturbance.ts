/**
 * How much a change disturbs a steady tone — pure functions over samples (no bytes, no devices).
 *
 * For a pure tone of angular frequency w every sample follows from the two before it:
 * `x[n] = 2·cos(w)·x[n−1] − x[n−2]`, at any level and phase. What is left over is everything that is not that
 * tone. A slow change of level leaves next to nothing, a jump leaves a spike about as high as the jump.
 */

export interface Disturbance {
  /** Highest spike, in dB relative to the tone's peak, before or after the change, whichever is higher. */
  readonly spikeDb: number;
  /** When it came, from the start of the recording. */
  readonly atMs: number;
  /** Level of the last tenth minus level of the first: what the change did to the tone. */
  readonly levelChangeDb: number;
}

const toDb = (ratio: number): number => 20 * Math.log10(ratio);

function rms(samples: Float32Array): number {
  let sum = 0;
  for (const sample of samples) sum += sample * sample;
  return Math.sqrt(sum / samples.length);
}

/** The recording has to start with at least a tenth of undisturbed tone. */
export function disturbanceOf(samples: Float32Array, sampleRate: number, toneHz: number): Disturbance {
  const tenth = Math.floor(samples.length / 10);
  if (tenth < sampleRate / toneHz) throw new RangeError("the recording is too short for this tone");
  const before = rms(samples.subarray(0, tenth));
  const after = rms(samples.subarray(-tenth));
  const factor = 2 * Math.cos((2 * Math.PI * toneHz) / sampleRate);
  let spike = 0;
  let at = 0;
  for (let n = 2; n < samples.length; n += 1) {
    const rest = Math.abs(samples[n]! - factor * samples[n - 1]! + samples[n - 2]!);
    if (rest > spike) [spike, at] = [rest, n];
  }
  return {
    spikeDb: toDb(spike / (Math.max(before, after) * Math.SQRT2)),
    atMs: (at * 1000) / sampleRate,
    levelChangeDb: toDb(after / before),
  };
}
