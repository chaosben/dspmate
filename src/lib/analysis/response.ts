/**
 * Magnitude responses for the curve display — textbook filters, computed, not measured on a device. What the
 * two DSPs do inside is not known, so the curve is an approximation and labelled as one.
 */

import type { BlockValues } from "../catalogue/index.ts";

const SAMPLE_RATE = 48000;

type Biquad = readonly [b0: number, b1: number, b2: number, a0: number, a1: number, a2: number];

/** The "Audio EQ Cookbook" shapes (R. Bristow-Johnson). */
function biquad(shape: "peak" | "low-shelf" | "high-shelf" | "low-pass" | "high-pass", frequency: number, q: number, gain: number): Biquad {
  const w = (2 * Math.PI * Math.min(frequency, SAMPLE_RATE * 0.49)) / SAMPLE_RATE;
  const cos = Math.cos(w);
  const alpha = Math.sin(w) / (2 * q);
  const a = 10 ** (gain / 40);
  const root = 2 * Math.sqrt(a) * alpha;
  switch (shape) {
    case "peak": return [1 + alpha * a, -2 * cos, 1 - alpha * a, 1 + alpha / a, -2 * cos, 1 - alpha / a];
    case "low-shelf":
      return [a * (a + 1 - (a - 1) * cos + root), 2 * a * (a - 1 - (a + 1) * cos), a * (a + 1 - (a - 1) * cos - root),
        a + 1 + (a - 1) * cos + root, -2 * (a - 1 + (a + 1) * cos), a + 1 + (a - 1) * cos - root];
    case "high-shelf":
      return [a * (a + 1 + (a - 1) * cos + root), -2 * a * (a - 1 + (a + 1) * cos), a * (a + 1 + (a - 1) * cos - root),
        a + 1 - (a - 1) * cos + root, 2 * (a - 1 - (a + 1) * cos), a + 1 - (a - 1) * cos - root];
    case "low-pass": return [(1 - cos) / 2, 1 - cos, (1 - cos) / 2, 1 + alpha, -2 * cos, 1 - alpha];
    default: return [(1 + cos) / 2, -(1 + cos), (1 + cos) / 2, 1 + alpha, -2 * cos, 1 - alpha];
  }
}

function biquadDb([b0, b1, b2, a0, a1, a2]: Biquad, frequency: number): number {
  const w = (2 * Math.PI * frequency) / SAMPLE_RATE;
  const power = (c0: number, c1: number, c2: number): number => (c0 + c1 * Math.cos(w) + c2 * Math.cos(2 * w)) ** 2 + (c1 * Math.sin(w) + c2 * Math.sin(2 * w)) ** 2;
  return 10 * Math.log10(Math.max(power(b0, b1, b2) / power(a0, a1, a2), 1e-12));
}

const BUTTERWORTH_Q = Math.SQRT1_2;
/** `x` = frequency over corner for a low-pass, its inverse for a high-pass. */
const butterworthDb = (order: number, x: number): number => -10 * Math.log10(1 + x ** (2 * order));

/** |Bessel polynomial|² at `s = jx`, relative to `x = 0`. */
function besselPower(order: number, x: number): number {
  let real = 0;
  let imaginary = 0;
  let constant = 1;
  let factor = 1; // a_k from the highest power down: a_n = 1
  for (let k = order; k >= 0; k -= 1) {
    const term = factor * x ** k;
    if (k % 4 === 0) real += term;
    else if (k % 4 === 1) imaginary += term;
    else if (k % 4 === 2) real -= term;
    else imaginary -= term;
    constant = factor;
    // a_(k-1) = a_k · (2n − k + 1)·k / (2·(n − k + 1))
    factor = (factor * (2 * order - k + 1) * k) / (2 * (order - k + 1));
  }
  return (real ** 2 + imaginary ** 2) / constant ** 2;
}
const besselCorner = new Map<number, number>();
/** Normalised to −3 dB at the corner. */
function besselDb(order: number, x: number): number {
  let corner = besselCorner.get(order);
  if (corner === undefined) {
    let [low, high] = [0, 20];
    for (let n = 0; n < 60; n += 1) {
      const middle = (low + high) / 2;
      if (besselPower(order, middle) < 2) low = middle;
      else high = middle;
    }
    corner = high;
    besselCorner.set(order, corner);
  }
  return -10 * Math.log10(besselPower(order, x * corner));
}

export type Response = (frequency: number) => number;
const FLAT: Response = () => 0;
const number = (value: unknown, otherwise: number): number => (typeof value === "number" && Number.isFinite(value) ? value : otherwise);

/** A high-pass or low-pass; `cells` are a custom filter's own. */
export function filterResponse(side: "high" | "low", { slope, frequency }: BlockValues, cells: readonly BlockValues[] = []): Response {
  const match = /^(butterworth|bessel|linkwitz-riley|custom)-(\d+)$/.exec(String(slope));
  if (match === null) return FLAT;
  const [, family, steepness] = match;
  const order = Number(steepness) / 6;
  const corner = number(frequency, 1000);
  const ratio = (f: number, at: number): number => (side === "low" ? f / at : at / f);
  switch (family) {
    case "butterworth": return (f) => butterworthDb(order, ratio(f, corner));
    case "bessel": return (f) => besselDb(order, ratio(f, corner));
    case "linkwitz-riley": return (f) => 2 * butterworthDb(order / 2, ratio(f, corner));
    default: break;
  }
  const [first, second] = cells;
  const secondCorner = number(second?.["frequency"], corner);
  const cell = (at: number, q: unknown): Response => {
    const coefficients = biquad(side === "low" ? "low-pass" : "high-pass", at, number(q, BUTTERWORTH_Q), 0);
    return (f) => biquadDb(coefficients, f);
  };
  if (order === 2) return cell(corner, first?.["q"]);
  const rest = cell(secondCorner, second?.["q"]);
  const start: Response = order === 3 ? (f) => butterworthDb(1, ratio(f, corner)) : cell(corner, first?.["q"]);
  return (f) => start(f) + rest(f);
}

export function bandResponse({ type, frequency, q, gain, bypassed }: BlockValues): Response {
  if (bypassed === true) return FLAT;
  const at = number(frequency, 1000);
  const [db, quality] = [number(gain, 0), number(q, BUTTERWORTH_Q)];
  switch (type) {
    case "peak": case "low-shelf": case "high-shelf": {
      if (db === 0) return FLAT;
      const coefficients = biquad(type, at, quality, db);
      return (f) => biquadDb(coefficients, f);
    }
    case "low-pass": case "high-pass": {
      const coefficients = biquad(type, at, quality, 0);
      return (f) => biquadDb(coefficients, f);
    }
    case "low-pass-6": return (f) => butterworthDb(1, f / at);
    case "low-pass-12": return (f) => butterworthDb(2, f / at);
    case "high-pass-6": return (f) => butterworthDb(1, at / f);
    case "high-pass-12": return (f) => butterworthDb(2, at / f);
    default: return FLAT; // an all-pass turns the phase only
  }
}

/** One band of a graphic equalizer; its width follows from the distance to the next centre. */
export function graphicResponse(centres: readonly number[], gains: readonly number[]): Response {
  const octaves = Math.log2((centres.at(-1) ?? 2) / (centres[0] ?? 1)) / Math.max(1, centres.length - 1);
  const q = 1 / (2 * Math.sinh((Math.LN2 / 2) * octaves));
  const bands = centres.flatMap((centre, n) => {
    const gain = gains[n] ?? 0;
    return gain === 0 ? [] : [biquad("peak", centre, q, gain)];
  });
  return (f) => bands.reduce((sum, band) => sum + biquadDb(band, f), 0);
}

export const summed = (responses: readonly Response[]): Response => (f) => responses.reduce((sum, response) => sum + response(f), 0);
