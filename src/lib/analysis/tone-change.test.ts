import { describe, expect, it } from "vitest";
import { spares, toneChange } from "./tone-change.ts";

// filters of real runs with one loudspeaker in an office
const SIX = [{ frequency: 193.9, q: 27, gain: -9.3 }];
const TWELVE = [{ frequency: 193.9, q: 12, gain: -12 }, { frequency: 238.7, q: 14, gain: -7.5 }, { frequency: 300.8, q: 30, gain: -3 }, { frequency: 2580, q: 30, gain: -3 }];

describe("change of the sound", () => {
  it("is nothing without a filter", () => {
    expect(toneChange([]).strongestDb).toBeCloseTo(0, 9);
    expect(spares([], "music")).toBe(true);
  });
  it("names the third that loses most", () => {
    expect(toneChange(SIX).strongestDb).toBeCloseTo(-1.6, 1);
    expect(toneChange(TWELVE).strongestDb).toBeCloseTo(-4.8, 1);
    expect(toneChange(TWELVE).atHz).toBeCloseTo(198, 0);
  });
  it("allows speech more than music in the bass, and less where it is understood", () => {
    expect([spares(SIX, "speech"), spares(SIX, "music")]).toEqual([true, true]);
    expect([spares(TWELVE, "speech"), spares(TWELVE, "music")]).toEqual([true, false]);
    const wide = { q: 6, gain: -8 };
    expect(spares([{ frequency: 300, ...wide }], "speech")).toBe(true);
    expect(spares([{ frequency: 2000, ...wide }], "speech")).toBe(false);
    expect([spares([{ frequency: 80, ...wide }], "speech"), spares([{ frequency: 80, ...wide }], "music")]).toEqual([true, false]);
  });
  it("counts many small cuts together", () => {
    const many = [200, 315, 500, 800, 1250, 2000, 3150, 5000].map((frequency) => ({ frequency, q: 8, gain: -5 }));
    expect(many.every((cut) => spares([cut], "music"))).toBe(true);
    expect(spares(many, "music")).toBe(false);
  });
});
