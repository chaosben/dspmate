/** Synthetic signals, spectrum by spectrum as in the app. */

import { describe, expect, it } from "vitest";
import { refined, RingingDetector, toneLevel, type Finding } from "./ringing.ts";
import { SpectrumAnalyser } from "./spectrum.ts";

const RATE = 48000;
const WINDOW = 4096;
const HOP = 1920; // 40 ms
const analyser = new SpectrumAnalyser(WINDOW);
const amp = (db: number): number => 10 ** (db / 20);

/** Repeatable noise. */
function noise(seed = 1): () => number {
  let state = seed;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 2 ** 31 - 1;
  };
}
type Signal = (seconds: number) => number;
const tone = (hz: number, db: (seconds: number) => number): Signal => (t) => amp(db(t)) * Math.sin(2 * Math.PI * hz * t);
const growing = (hz: number, dbPerSecond: number, from = -75): Signal => tone(hz, (t) => Math.min(-6, from + dbPerSecond * t));

function run(signal: Signal, seconds: number, backgroundDb = -60): (Finding & { at: number })[] {
  const detector = new RingingDetector();
  const hiss = noise();
  const samples = Float32Array.from({ length: Math.round(seconds * RATE) }, (_, n) => signal(n / RATE) + amp(backgroundDb) * hiss());
  const found: (Finding & { at: number })[] = [];
  for (let end = WINDOW; end <= samples.length; end += HOP) {
    const at = (end / RATE) * 1000;
    const finding = detector.feed(analyser.analyse(samples.subarray(end - WINDOW, end), RATE), at);
    if (finding !== undefined) found.push({ ...finding, at });
  }
  return found;
}

describe("feedback is found", () => {
  it.each([[125, 40], [317, 25], [803, 60], [2517, 120], [6300, 200], [11800, 60]])("%d Hz growing by %d dB a second", (hz, rate) => {
    const [first] = run(growing(hz, rate), 5);
    expect(first).toBeDefined();
    expect(Math.abs((first?.frequency ?? 0) / hz - 1)).toBeLessThan(hz < 200 ? 0.02 : 0.006);
    expect(first?.db).toBeLessThan(-12);
  });
  it.each([[125, 5], [440, 4], [1000, 6], [5200, 8]])("%d Hz growing slowly, by %d dB a second", (hz, rate) => {
    const [first] = run(growing(hz, rate, -70), 12);
    expect(["growing", "standing"]).toContain(first?.kind);
    expect(Math.abs((first?.frequency ?? 0) / hz - 1)).toBeLessThan(hz < 200 ? 0.02 : 0.006);
    expect(first?.db).toBeLessThan(-30);
  });
  it("within a third of a second of standing out, even when it grows fast", () => {
    const [first] = run(growing(2517, 200, -70), 1);
    expect(first?.at).toBeLessThan(420);
  });
  it("two at once, one after the other", () => {
    const found = run((t) => growing(803, 50)(t) + growing(3150, 60)(t), 3);
    expect(new Set(found.map(({ frequency }) => Math.round(frequency / 50) * 50))).toEqual(new Set([800, 3150]));
  });
  it("when it stands at its limit", () => {
    expect(run(tone(1000, () => -30), 3)[0]).toMatchObject({ kind: "standing" });
  });
  it("at once when it is loud", () => {
    const [first] = run(tone(1000, () => -5), 1);
    expect(first?.kind).toBe("loud");
    expect(first?.at).toBeLessThan(250);
  });
  it("under speech", () => {
    const found = run((t) => speech(t) + growing(2517, 60, -70)(t), 3);
    expect(found[0]?.frequency).toBeGreaterThan(2490);
    expect(found[0]?.frequency).toBeLessThan(2540);
  });
});

/** A voice: a gliding fundamental with overtones, in syllables. */
const speech: Signal = (t) => {
  const phase = 2 * Math.PI * (130 * t + (18 / (2 * Math.PI * 0.7)) * Math.sin(2 * Math.PI * 0.7 * t));
  const syllable = Math.max(0, Math.sin(2 * Math.PI * 2.7 * t)) ** 0.5;
  let sum = 0;
  for (let k = 1; k <= 20; k += 1) sum += Math.sin(k * phase) / k;
  return amp(-26) * syllable * sum;
};
/** Notes with a fast attack that ring out, with overtones. */
const music: Signal = (t) => {
  const notes = [220, 277.2, 329.6, 440, 370, 293.7];
  const beat = Math.floor(t / 0.4);
  const since = t - beat * 0.4;
  const hz = notes[beat % notes.length] ?? 220;
  let sum = 0;
  for (let k = 1; k <= 8; k += 1) sum += Math.sin(2 * Math.PI * hz * k * t) / k;
  return amp(-24) * Math.min(1, since / 0.01) * Math.exp(-3 * since) * sum;
};
/** A held note that swells, as a string or an organ would. */
const swell: Signal = (t) => {
  let sum = 0;
  for (let k = 1; k <= 6; k += 1) sum += Math.sin(2 * Math.PI * 392 * k * t) / k;
  return amp(-50 + Math.min(30, 12 * t)) * sum;
};

describe("everything else is left alone", () => {
  it.each([["speech", speech], ["music", music], ["a swelling note", swell], ["noise", () => 0]] as const)("%s", (name, signal) => {
    expect(run(signal, 10, name === "noise" ? -20 : -60)).toEqual([]);
  }, 30_000);
  it("a tone that dies away", () => {
    expect(run(tone(1000, (t) => -15 - 20 * t), 3)).toEqual([]);
  });
  it("a tone it was told to ignore", () => {
    const detector = new RingingDetector();
    for (let n = 0; n < 60; n += 1) {
      const samples = Float32Array.from({ length: WINDOW }, (_, k) => amp(-30) * Math.sin((2 * Math.PI * 1000 * (k + n * HOP)) / RATE));
      expect(detector.feed(analyser.analyse(samples, RATE), n * 40, [{ frequency: 1003, until: 1e6 }])).toBeUndefined();
    }
  });
});

it("reads frequency and level of a tone from a longer window", () => {
  const long = new SpectrumAnalyser(16384);
  const samples = Float32Array.from({ length: 16384 }, (_, n) => amp(-20) * Math.sin((2 * Math.PI * 318.4 * n) / RATE));
  const spectrum = long.analyse(samples, RATE);
  expect(refined(spectrum, 325, RATE / WINDOW)).toBeCloseTo(318.4, 0);
  expect(toneLevel(spectrum, 318)).toBeGreaterThan(-22);
  expect(refined(spectrum, 2000, RATE / WINDOW)).toBe(2000);
});
