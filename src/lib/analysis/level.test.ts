import { describe, expect, it } from "vitest";
import { isQuiet, judgeGain, judgeSteadiness, levelOf, strongestFrequency, type Reading, judgePath } from "./level.ts";

const sine = (length: number, amplitude: number): Float32Array =>
  Float32Array.from({ length }, (_, n) => amplitude * Math.sin((2 * Math.PI * 64 * n) / length));
const reading = (rmsDb: number, frequencyHz: number | undefined = 1000, peakDb = rmsDb + 3): Reading => ({ rmsDb, peakDb, frequencyHz });
const series = (levels: readonly number[]): Reading[] => levels.map((level) => reading(level));

describe("level", () => {
  it("reads a full-scale sine as 0 dB peak and −3 dB RMS", () => {
    const { rmsDb, peakDb } = levelOf(sine(4096, 1));
    expect(rmsDb).toBeCloseTo(-3.01, 2);
    expect(peakDb).toBeCloseTo(0, 2);
  });
  it("reads silence as −∞", () => expect(levelOf(new Float32Array(16)).rmsDb).toBe(-Infinity));
});

describe("input gain", () => {
  it("fits when it was loud enough once", () => expect(judgeGain([reading(-80), reading(-35), reading(-80)])).toBe("fits"));
  it("is too quiet when it never was, and without any signal", () => {
    expect(judgeGain([reading(-70), reading(-65)])).toBe("too-quiet");
    expect(judgeGain([reading(-Infinity)])).toBe("too-quiet");
    expect(judgeGain([])).toBe("too-quiet");
  });
  it("is clipped by a single moment, however quiet the rest", () => expect(judgeGain([reading(-70), reading(-6, 1000, 0), reading(-70)])).toBe("clipped"));
});

describe("silence before a test", () => {
  const swinging = (middle: number, swing: number) => Array.from({ length: 42 }, (_, n) => reading(middle + (swing / 2) * Math.sin(n)));
  it("is what a room makes by itself, with a cough in it or not", () => {
    expect(isQuiet(swinging(-73, 3))).toBe(true);
    expect(isQuiet([...swinging(-73, 3), reading(-40), reading(-45)])).toBe(true);
    expect(isQuiet([reading(-Infinity), reading(-Infinity)])).toBe(true);
    expect(isQuiet([])).toBe(true);
  });
  it("is not music, loud or soft, nor speech with its pauses", () => {
    expect(isQuiet(swinging(-46, 5))).toBe(false);
    expect(isQuiet(swinging(-65, 9))).toBe(false);
    expect(isQuiet(Array.from({ length: 42 }, (_, n) => reading(n % 7 < 4 ? -48 : -72)))).toBe(false);
  });
});

describe("strongest frequency", () => {
  const rate = 48000;
  // a parabola in dB, as a windowed line looks near its top
  const spectrum = (hz: number): Float32Array =>
    Float32Array.from({ length: 8192 }, (_, bin) => -20 - 3 * (bin - (hz * 2 * 8192) / rate) ** 2);
  it.each([100, 997.3, 12345.6])("finds %f Hz between the bins", (hz) => {
    expect(strongestFrequency(spectrum(hz), rate)).toBeCloseTo(hz, 1);
  });
  it("ignores a DC offset", () => {
    const withDc = spectrum(1000);
    withDc.fill(0, 0, 4);
    expect(strongestFrequency(withDc, rate)).toBeCloseTo(1000, 1);
  });
  it("never leaves the audible range on a falling slope", () => {
    const slope = Float32Array.from({ length: 8192 }, (_, bin) => -bin);
    expect(strongestFrequency(slope, rate, -Infinity)).toBeGreaterThanOrEqual(20);
  });
  it("finds nothing in silence", () => {
    expect(strongestFrequency(new Float32Array(8192).fill(-Infinity), rate)).toBeUndefined();
    expect(strongestFrequency(new Float32Array(8192).fill(-120), rate)).toBeUndefined();
  });
});

describe("steadiness", () => {
  it("accepts a constant tone", () => expect(judgeSteadiness(series(Array(40).fill(-20))).verdict).toBe("steady"));
  it("catches a gain control that pulls the level up", () => {
    const result = judgeSteadiness(series(Array.from({ length: 40 }, (_, n) => -40 + n * 0.3)));
    expect(result.verdict).toBe("level-changes");
    expect(result.driftDb).toBeCloseTo(9, 1);
  });
  it("catches a noise filter that removes the tone", () => {
    const fading = [...Array<number>(10).fill(-20), ...Array<number>(30).fill(-80)];
    expect(judgeSteadiness(series(fading)).verdict).toBe("level-changes");
  });
  it("catches a slow drift inside the allowed spread", () => {
    expect(judgeSteadiness(series(Array.from({ length: 40 }, (_, n) => -20 + n * 0.02))).verdict).toBe("level-changes");
  });
  it("names clipping, silence and a moving tone", () => {
    expect(judgeSteadiness(Array(10).fill(reading(-3, 1000, 0))).verdict).toBe("clipped");
    expect(judgeSteadiness(Array(10).fill(reading(-Infinity, undefined))).verdict).toBe("too-quiet");
    expect(judgeSteadiness([...Array(9).fill(reading(-20)), reading(-20, 1100)]).verdict).toBe("frequency-changes");
  });
  it("refuses a judgement on too few readings", () => expect(() => judgeSteadiness(series([-20]))).toThrow(RangeError));
});

describe("judgePath", () => {
  const RATE = 48000;
  const tone = (amplitude: number, change: (s: number) => number = () => 1): Float32Array =>
    Float32Array.from({ length: RATE * 2 }, (_, n) => amplitude * change(n / RATE) * Math.sin((2 * Math.PI * 1000 * n) / RATE));
  it("passes a path that hands the signal on", () => {
    expect(judgePath(tone(0.1), tone(0.01), RATE, 20)).toMatchObject({ verdict: "unchanged" });
  });
  it("notices a gain control: level creeping up, or the quiet tone lifted", () => {
    expect(judgePath(tone(0.1, (s) => 1 + s / 20), tone(0.01), RATE, 20).verdict).toBe("altered");
    expect(judgePath(tone(0.1), tone(0.012), RATE, 20).verdict).toBe("altered");
  });
  it("tells silence and clipping apart from a verdict", () => {
    expect(judgePath(tone(0.1), tone(0), RATE, 20).verdict).toBe("too-quiet");
    expect(judgePath(tone(1), tone(0.1), RATE, 20).verdict).toBe("clipped");
  });
});
