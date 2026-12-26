import { describe, expect, it } from "vitest";
import { profile } from "../profiles/phonic-i2600.ts";
import { feeding, lanes } from "./routing-lines.ts";

const drawn = (rows: ReturnType<typeof lanes>): string[] =>
  rows.map((row) => row.map(({ up, down, joins }) => (joins ? (up && down ? "├" : up ? "└" : "┌") : up ? "│" : "·")).join(""));

describe("routing lines", () => {
  it("counts a sum of inputs as its members", () => {
    expect([[0], [1], [2], []].map((chosen) => feeding(profile.topology.routing, chosen))).toEqual([[0], [1], [0, 1], []]);
  });
  it("runs each lane from its input to the last output it feeds", () => {
    expect(drawn(lanes(2, [[0], [1], [0, 1], [1]]))).toEqual(["┌·", "│┌", "├│", "│├", "└├", "·└"]);
  });
  it("draws nothing for an input that feeds no output", () => {
    expect(drawn(lanes(2, [[1], []]))).toEqual(["··", "·┌", "·└", "··"]);
  });
});
