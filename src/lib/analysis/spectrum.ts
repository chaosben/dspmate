/** Spectra of audio windows and what a display makes of them. A full-scale sine reads 0 dB. */

export interface Spectrum {
  /** Bins from 0 Hz to half the sample rate. */
  readonly db: Float32Array;
  readonly binHz: number;
}

/** Below this nothing is told apart from silence. */
export const SILENCE_DB = -140;
/** How many bins' worth of noise a Hann window lets into one. */
const HANN_NOISE_BINS = 1.5;

/** Turns windows of one length into spectra; keeps its tables. */
export class SpectrumAnalyser {
  readonly length: number;
  readonly #window: Float64Array;
  readonly #cos: Float64Array;
  readonly #sin: Float64Array;
  readonly #re: Float64Array;
  readonly #im: Float64Array;

  constructor(length: number) {
    if (length < 4 || !Number.isInteger(Math.log2(length))) throw new RangeError(`${length} is no power of two`);
    this.length = length;
    this.#window = Float64Array.from({ length }, (_, n) => 0.5 - 0.5 * Math.cos((2 * Math.PI * n) / length));
    this.#cos = Float64Array.from({ length: length / 2 }, (_, n) => Math.cos((2 * Math.PI * n) / length));
    this.#sin = Float64Array.from({ length: length / 2 }, (_, n) => -Math.sin((2 * Math.PI * n) / length));
    this.#re = new Float64Array(length);
    this.#im = new Float64Array(length);
  }

  analyse(samples: Float32Array, sampleRate: number): Spectrum {
    const { length } = this;
    if (samples.length !== length) throw new RangeError(`expected ${length} samples, got ${samples.length}`);
    const [re, im, cos, sin] = [this.#re, this.#im, this.#cos, this.#sin];
    const shift = 32 - Math.log2(length);
    for (let n = 0; n < length; n += 1) {
      re[reversed(n, shift)] = (samples[n] ?? 0) * (this.#window[n] ?? 0);
    }
    im.fill(0);
    for (let half = 1; half < length; half *= 2) {
      const stride = length / (2 * half);
      for (let start = 0; start < length; start += 2 * half) {
        for (let k = 0; k < half; k += 1) {
          const [a, b] = [start + k, start + k + half];
          const [c, s] = [cos[k * stride] ?? 0, sin[k * stride] ?? 0];
          const [x, y] = [re[b] ?? 0, im[b] ?? 0];
          const [tr, ti] = [x * c - y * s, x * s + y * c];
          const [ar, ai] = [re[a] ?? 0, im[a] ?? 0];
          re[b] = ar - tr;
          im[b] = ai - ti;
          re[a] = ar + tr;
          im[a] = ai + ti;
        }
      }
    }
    // the window halves the amplitude, and half of it sits at the negative frequency
    const scale = (4 / length) ** 2;
    const db = Float32Array.from({ length: length / 2 }, (_, n) => Math.max(SILENCE_DB, 10 * Math.log10(((re[n] ?? 0) ** 2 + (im[n] ?? 0) ** 2) * scale)));
    return { db, binHz: sampleRate / length };
  }
}

function reversed(value: number, shift: number): number {
  let bits = value;
  bits = ((bits >>> 1) & 0x55555555) | ((bits & 0x55555555) << 1);
  bits = ((bits >>> 2) & 0x33333333) | ((bits & 0x33333333) << 2);
  bits = ((bits >>> 4) & 0x0f0f0f0f) | ((bits & 0x0f0f0f0f) << 4);
  bits = ((bits >>> 8) & 0x00ff00ff) | ((bits & 0x00ff00ff) << 8);
  return (((bits >>> 16) | (bits << 16)) >>> 0) >>> shift;
}

const power = (db: number): number => 10 ** (db / 10);
const decibel = (value: number): number => Math.max(SILENCE_DB, 10 * Math.log10(value));

/** What several signals of the same shape add up to when they are not related, each at its own level. */
export function mixed(parts: readonly { readonly spectrum: Spectrum; readonly db: number }[]): Spectrum | undefined {
  const [first, ...rest] = parts;
  if (first === undefined) return undefined;
  if (rest.length === 0) return first.db === 0 ? first.spectrum : { ...first.spectrum, db: first.spectrum.db.map((db) => Math.max(SILENCE_DB, db + first.db)) };
  const weights = parts.map(({ db }) => power(db));
  return { ...first.spectrum, db: first.spectrum.db.map((_, bin) => decibel(parts.reduce((sum, { spectrum }, n) => sum + power(spectrum.db[bin] ?? SILENCE_DB) * (weights[n] ?? 0), 0))) };
}

/** Level at a frequency between two bins. */
function levelAt({ db, binHz }: Spectrum, frequency: number): number {
  const at = frequency / binHz;
  const bin = Math.floor(at);
  const [low, high] = [db[bin] ?? SILENCE_DB, db[bin + 1] ?? SILENCE_DB];
  return low + (high - low) * (at - bin);
}

/** `points + 1` levels at equal ratios from `low` to `high`; a peak between two points is not lost. */
export function trace(spectrum: Spectrum, low: number, high: number, points: number): Float32Array {
  const ratio = (high / low) ** (1 / points);
  return Float32Array.from({ length: points + 1 }, (_, n) => {
    const centre = low * ratio ** n;
    let top = levelAt(spectrum, centre);
    const last = Math.floor((centre * Math.sqrt(ratio)) / spectrum.binHz);
    for (let bin = Math.ceil(centre / Math.sqrt(ratio) / spectrum.binHz); bin <= last; bin += 1) top = Math.max(top, spectrum.db[bin] ?? SILENCE_DB);
    return top;
  });
}

/** The 31 bands of a third-octave display. */
export const THIRDS: readonly number[] = Array.from({ length: 31 }, (_, n) => 1000 * 2 ** ((n - 17) / 3));

/** Level within each band; neighbours meet half way, by ratio. A sine reads its own level. */
export function bandLevels({ db, binHz }: Spectrum, centres: readonly number[]): number[] {
  return centres.map((centre, n) => {
    const down = n > 0 ? centre / (centres[n - 1] ?? 1) : (centres[1] ?? centre * 2) / centre;
    const up = n < centres.length - 1 ? (centres[n + 1] ?? 1) / centre : down;
    const [low, high] = [centre / Math.sqrt(down) / binHz, (centre * Math.sqrt(up)) / binHz];
    let sum = 0;
    // a bin on the border belongs to both bands by its share
    for (let bin = Math.round(low); bin <= Math.round(high); bin += 1) {
      const share = Math.min(high, bin + 0.5) - Math.max(low, bin - 0.5);
      if (share > 0) sum += power(db[bin] ?? SILENCE_DB) * share;
    }
    return decibel(sum / HANN_NOISE_BINS);
  });
}

/** The highest of late, sinking by `fallDb`. */
export const held = (before: ArrayLike<number> | undefined, now: ArrayLike<number>, fallDb: number): Float32Array =>
  Float32Array.from(now, (db, n) => Math.max(db, before?.length === now.length ? (before[n] ?? SILENCE_DB) - fallDb : SILENCE_DB));

export interface Peak {
  readonly frequency: number;
  readonly db: number;
  /** How far it stands out of what surrounds it. */
  readonly over: number;
}

export interface PeakSearch {
  readonly lowHz: number;
  readonly highHz: number;
  readonly floorDb: number;
  readonly overDb: number;
}

/** A Hann window spreads a sine over this many bins to either side. */
const LOBE_BINS = 3;
const NEIGHBOUR_BINS = 10;
/** Surroundings: a sixth of an octave to either side, or a few bins where that is less. */
const NEIGHBOUR_RATIO = 2 ** (1 / 6) - 1;

/** Narrow peaks, the highest first. */
export function peaksOf({ db, binHz }: Spectrum, { lowHz, highHz, floorDb, overDb }: PeakSearch): Peak[] {
  const peaks: Peak[] = [];
  const last = Math.min(db.length - 2, Math.floor(highHz / binHz));
  for (let bin = Math.max(2, Math.ceil(lowHz / binHz)); bin <= last; bin += 1) {
    const at = db[bin] ?? SILENCE_DB;
    const [left, right] = [db[bin - 1] ?? SILENCE_DB, db[bin + 1] ?? SILENCE_DB];
    if (at < floorDb || at <= left || at < right) continue;
    const reach = Math.max(NEIGHBOUR_BINS, Math.round(bin * NEIGHBOUR_RATIO));
    const around: number[] = [];
    for (let n = bin - reach; n <= bin + reach; n += 1) {
      const level = db[Math.abs(n)];
      if (Math.abs(n - bin) > LOBE_BINS && level !== undefined) around.push(level);
    }
    around.sort((a, b) => a - b);
    const over = at - (around[Math.floor(around.length / 2)] ?? SILENCE_DB);
    if (over < overDb) continue;
    const curvature = left - 2 * at + right;
    const shift = curvature < 0 ? (0.5 * (left - right)) / curvature : 0;
    peaks.push({ frequency: (bin + shift) * binHz, db: at - 0.25 * (left - right) * shift, over });
  }
  return peaks.sort((a, b) => b.db - a.db);
}
