import { describe, expect, it } from "vitest";
import { matchChannels, type MatchRecord } from "./channel-match.ts";

/** Unrelated programmes that move by several dB. */
const programme = (which: number, n: number): number => -40 + 6 * Math.sin(n * (0.7 + which * 0.31) + which) + 4 * Math.sin(n * (1.9 + which * 0.17));
const record = (count: number, channels: (n: number) => number[], inputs: (n: number) => (number | null)[]): MatchRecord[] =>
  Array.from({ length: count }, (_, n) => ({ channels: channels(n), inputs: inputs(n) }));

describe("matching channels to inputs", () => {
  it("finds swapped channels, on another scale and a reading late", () => {
    const records = record(30, (n) => [programme(0, n), programme(1, n)], (n) => [90 + programme(1, n - 1), 90 + programme(0, n - 1)]);
    expect(matchChannels(records)).toEqual([{ kind: "found", channel: 1 }, { kind: "found", channel: 0 }]);
  });
  it("finds four inputs among eight channels", () => {
    const wired = [5, 2, 7, 0];
    const records = record(40, (n) => Array.from({ length: 8 }, (_, channel) => programme(channel, n)), (n) => wired.map((channel) => programme(channel, n)));
    expect(matchChannels(records)).toEqual(wired.map((channel) => ({ kind: "found", channel })));
  });
  it("does not choose between channels that carry the same", () => {
    const records = record(30, (n) => [programme(0, n), programme(0, n) - 6], (n) => [programme(0, n), programme(0, n)]);
    expect(matchChannels(records)).toEqual([{ kind: "alike" }, { kind: "alike" }]);
  });
  it("says when there is too little to compare", () => {
    expect(matchChannels(record(30, () => [-40], () => [-20]))).toEqual([{ kind: "silent" }]);
    expect(matchChannels(record(30, (n) => [programme(0, n)], () => [null]))).toEqual([{ kind: "silent" }]);
    expect(matchChannels(record(5, (n) => [programme(0, n)], (n) => [programme(0, n)]))).toEqual([{ kind: "silent" }]);
  });
  it("says when an input fits no channel", () => {
    expect(matchChannels(record(40, (n) => [programme(0, n)], (n) => [programme(5, n)]))).toEqual([{ kind: "none" }]);
  });
});
