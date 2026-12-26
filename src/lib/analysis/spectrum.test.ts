import { describe, expect, it } from "vitest";
import { bandLevels, held, mixed, peaksOf, SILENCE_DB, SpectrumAnalyser, THIRDS, trace } from "./spectrum.ts";

const RATE = 48000;
const LENGTH = 16384;
const analyser = new SpectrumAnalyser(LENGTH);
const sines = (parts: readonly (readonly [hz: number, db: number])[], length = LENGTH): Float32Array =>
  Float32Array.from({ length }, (_, n) => parts.reduce((sum, [hz, db]) => sum + 10 ** (db / 20) * Math.sin((2 * Math.PI * hz * n) / RATE), 0));
const spectrumOf = (...parts: readonly (readonly [number, number])[]) => analyser.analyse(sines(parts), RATE);
const SEARCH = { lowHz: 40, highHz: 18000, floorDb: -80, overDb: 15 };

describe("spectrum", () => {
  it("agrees with the definition of the Fourier transform", () => {
    const small = new SpectrumAnalyser(16);
    const samples = Float32Array.from({ length: 16 }, (_, n) => Math.sin(n * n) / 2);
    const { db } = small.analyse(samples, 16);
    for (let k = 1; k < 8; k += 1) {
      let [re, im] = [0, 0];
      samples.forEach((sample, n) => {
        const windowed = sample * (0.5 - 0.5 * Math.cos((2 * Math.PI * n) / 16));
        re += windowed * Math.cos((2 * Math.PI * k * n) / 16);
        im -= windowed * Math.sin((2 * Math.PI * k * n) / 16);
      });
      expect(db[k]).toBeCloseTo(20 * Math.log10((Math.hypot(re, im) * 4) / 16), 3);
    }
  });
  it.each([[63, -20], [997, -6], [3150.7, -40], [12000, 0]])("finds a sine of %d Hz at %d dB", (hz, db) => {
    const [peak, ...others] = peaksOf(spectrumOf([hz, db]), SEARCH);
    expect(Math.abs((peak?.frequency ?? 0) - hz)).toBeLessThan(0.3);
    // half way between two bins a parabola falls about 0.35 dB short of a Hann window's true peak
    expect(Math.abs((peak?.db ?? 0) - db)).toBeLessThan(0.4);
    expect(others.filter((other) => other.db > db - 60)).toEqual([]);
  });
  it("tells two tones apart, the louder first", () => {
    const peaks = peaksOf(spectrumOf([1000, -30], [1100, -20]), SEARCH);
    expect(peaks.slice(0, 2).map(({ frequency }) => Math.round(frequency))).toEqual([1100, 1000]);
  });
  it("finds no peak in silence", () => {
    const silence = analyser.analyse(new Float32Array(LENGTH), RATE);
    expect(peaksOf(silence, SEARCH)).toEqual([]);
    expect(silence.db.every((db) => db === SILENCE_DB)).toBe(true);
  });
  it("puts a tone into its third-octave band at its own level", () => {
    const levels = bandLevels(spectrumOf([1000, -12]), THIRDS);
    expect(levels[17]).toBeCloseTo(-12, 0);
    expect(levels.filter((db) => db > -50)).toHaveLength(1);
  });
  it("keeps a narrow peak in the trace whatever the number of points", () => {
    const spectrum = spectrumOf([5003, -10]);
    for (const points of [100, 317, 900]) expect(Math.max(...trace(spectrum, 20, 20000, points))).toBeGreaterThan(-12);
  });
  it("adds unrelated signals by their power, each with its weight", () => {
    const spectrum = spectrumOf([1000, -20]);
    const top = (parts: Parameters<typeof mixed>[0]): number => Math.max(...(mixed(parts)?.db ?? []));
    expect(top([{ spectrum, db: 0 }, { spectrum, db: 0 }]) - top([{ spectrum, db: 0 }])).toBeCloseTo(3.01, 1);
    expect(top([{ spectrum, db: -6 }]) - top([{ spectrum, db: 0 }])).toBeCloseTo(-6, 3);
    expect(mixed([])).toBeUndefined();
  });
  it("holds a peak and lets it sink", () => {
    expect([...held([-10, -40], [-30, -30], 2)]).toEqual([-12, -30]);
    expect([...held(undefined, [-30], 2)]).toEqual([-30]);
  });
});
