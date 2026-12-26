/** The lines beside the channel list: one lane per input, from its row down to the last output it feeds. */

import type { Matrix } from "../profiles/types.ts";

/** What one lane draws in one row. `joins`: a branch leads from the lane into the row. */
export interface LanePart {
  readonly up: boolean;
  readonly down: boolean;
  readonly joins: boolean;
}
const NOTHING: LanePart = { up: false, down: false, joins: false };

/** The inputs that reach an output, a sum of inputs counted as its members. */
export function feeding(routing: Matrix, chosen: readonly number[]): readonly number[] {
  const inputs = chosen.flatMap((source) => {
    const from = routing.sources[source];
    return from === undefined ? [] : from.kind === "strip" ? [from.input] : from.of;
  });
  return [...new Set(inputs)].sort((a, b) => a - b);
}

/** Rows are the inputs, then the outputs. `fed[k]`: the inputs that reach output k. Result: `[row][lane]`. */
export function lanes(inputCount: number, fed: readonly (readonly number[])[]): readonly (readonly LanePart[])[] {
  const last = Array.from({ length: inputCount }, (_, input) => fed.reduce((end, inputs, k) => (inputs.includes(input) ? inputCount + k : end), -1));
  return Array.from({ length: inputCount + fed.length }, (_, row) =>
    last.map((end, input): LanePart =>
      end < 0 || row < input || row > end ? NOTHING : { up: row > input, down: row < end, joins: row === input || (fed[row - inputCount]?.includes(input) ?? false) },
    ),
  );
}
