import { describe, expect, it } from "vitest";
import { bandResponse, filterResponse, graphicResponse } from "./response.ts";

const at1k = (slope: string) => filterResponse("low", { slope, frequency: 1000 });

describe("filters", () => {
  it.each([["butterworth-6", -3.01], ["butterworth-24", -3.01], ["butterworth-48", -3.01], ["bessel-12", -3.01], ["bessel-48", -3.01], ["linkwitz-riley-12", -6.02], ["linkwitz-riley-48", -6.02]])(
    "%s is at %s dB at its corner", (slope, db) => expect(at1k(slope)(1000)).toBeCloseTo(db, 1));
  it.each([["butterworth-12", 12], ["linkwitz-riley-24", 24], ["bessel-18", 18]])("%s falls by its slope per octave", (slope, db) => {
    const response = at1k(slope);
    expect(response(32000) - response(64000)).toBeCloseTo(db, 0);
  });
  it("mirrors a high-pass, and does nothing in bypass", () => {
    const high = filterResponse("high", { slope: "bessel-24", frequency: 1000 });
    expect(high(500)).toBeCloseTo(at1k("bessel-24")(2000), 6);
    expect(filterResponse("high", { slope: "bypass", frequency: 1000 })(20)).toBe(0);
  });
  it("takes a custom filter's cells", () => {
    const flat = filterResponse("low", { slope: "custom-12", frequency: 1000 }, [{ q: Math.SQRT1_2 }]);
    expect(flat(1000)).toBeCloseTo(-3.01, 1);
    const peaky = filterResponse("low", { slope: "custom-24", frequency: 1000 }, [{ q: 4 }, { frequency: 1000, q: 1 }]);
    expect(peaky(1000)).toBeCloseTo(20 * Math.log10(4), 1);
  });
});

describe("bands", () => {
  const band = { type: "peak", frequency: 1000, q: 5, gain: -6, bypassed: false };
  it("reaches its gain at its centre and leaves the rest alone", () => {
    expect(bandResponse(band)(1000)).toBeCloseTo(-6, 6);
    expect(Math.abs(bandResponse(band)(100))).toBeLessThan(0.05);
    expect(bandResponse({ ...band, bypassed: true })(1000)).toBe(0);
  });
  it("puts a shelf on its own side", () => {
    const shelf = bandResponse({ ...band, type: "low-shelf", q: 0.7, gain: 6 });
    expect(shelf(20)).toBeCloseTo(6, 1);
    expect(shelf(15000)).toBeCloseTo(0, 1);
  });
  it("adds graphic bands", () => {
    const centres = [500, 1000, 2000];
    expect(graphicResponse(centres, [0, 6, 0])(1000)).toBeCloseTo(6, 6);
    expect(graphicResponse(centres, [6, 6, 6])(1000)).toBeGreaterThan(6);
  });
});
