import { describe, expect, it } from "vitest";
import { GUIDES, rangeText } from "./frequency-guides.ts";

describe("frequency guides", () => {
  it("have an id of their own", () => {
    expect(new Set(GUIDES.map(({ id }) => id)).size).toBe(GUIDES.length);
  });

  it.each(GUIDES)("$id: zones rise, do not overlap and stay on the curve", ({ zones }) => {
    expect(zones.length).toBeGreaterThan(0);
    let end = 20;
    for (const { from, to } of zones) {
      expect(from).toBeGreaterThanOrEqual(end);
      expect(to).toBeGreaterThan(from);
      end = to;
    }
    expect(end).toBeLessThanOrEqual(20000);
  });

  it("speech covers the whole range without a gap", () => {
    const zones = GUIDES.find(({ id }) => id === "speech")?.zones ?? [];
    expect([20, ...zones.map(({ to }) => to)]).toEqual([...zones.map(({ from }) => from), 20000]);
  });

  it("names a range with its units", () => {
    const text = (from: number, to: number): string => rangeText({ from, to, advice: "keep", text: "guide.speech" }, (value, digits) => value.toFixed(digits));
    expect(text(100, 500)).toBe("100–500 Hz");
    expect(text(1000, 4000)).toBe("1–4 kHz");
    expect(text(500, 1500)).toBe("500 Hz – 1.5 kHz");
  });
});
