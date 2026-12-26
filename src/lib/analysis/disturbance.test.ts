import { describe, expect, it } from "vitest";
import { disturbanceOf } from "./disturbance.ts";

const RATE = 48000;
const HZ = 1000;
/** A tone whose level follows `gain(ms)`, with a little noise as from a real converter. */
function tone(gain: (ms: number) => number): Float32Array {
  let seed = 1;
  const noise = (): number => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5) * 2e-5;
  return Float32Array.from({ length: RATE * 0.7 }, (_, n) => 0.1 * gain((n * 1000) / RATE) * Math.sin((2 * Math.PI * HZ * n) / RATE + 0.7) + noise());
}
/** Jumps at a sample where the tone is near its peak. */
const JUMP_MS = 300.15;

describe("disturbance of a steady tone", () => {
  it("finds next to nothing in an unchanged tone", () => {
    const { spikeDb, levelChangeDb } = disturbanceOf(tone(() => 1), RATE, HZ);
    expect(spikeDb).toBeLessThan(-65);
    expect(levelChangeDb).toBeCloseTo(0, 2);
  });
  it("finds a jump of level, when it came and how far it went", () => {
    const { spikeDb, atMs, levelChangeDb } = disturbanceOf(tone((ms) => (ms < JUMP_MS ? 1 : 0.5)), RATE, HZ);
    expect(spikeDb).toBeGreaterThan(-9);
    expect(spikeDb).toBeLessThan(-5);
    expect(atMs).toBeCloseTo(JUMP_MS, 0);
    expect(levelChangeDb).toBeCloseTo(-6.02, 1);
  });
  it("finds a reversed polarity, which leaves the level alone", () => {
    const { spikeDb, levelChangeDb } = disturbanceOf(tone((ms) => (ms < JUMP_MS ? 1 : -1)), RATE, HZ);
    expect(spikeDb).toBeGreaterThan(3);
    expect(levelChangeDb).toBeCloseTo(0, 1);
  });
  it("lets a slow fade pass", () => {
    const { spikeDb, levelChangeDb } = disturbanceOf(tone((ms) => 1 - 0.5 * Math.min(1, Math.max(0, (ms - 300) / 50))), RATE, HZ);
    expect(spikeDb).toBeLessThan(-50);
    expect(levelChangeDb).toBeCloseTo(-6.02, 1);
  });
  it("refuses a recording shorter than the tone needs", () => {
    expect(() => disturbanceOf(new Float32Array(100), RATE, HZ)).toThrow(/too short/);
  });
});
