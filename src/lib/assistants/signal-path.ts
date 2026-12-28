/** Which inputs a channel hears, and how loud the routing lets them through. */

import type { CanonicalState } from "../catalogue/index.ts";
import type { DeviceProfile } from "../profiles/types.ts";
import type { StripRef } from "../protocol/driver.ts";

export interface SignalPath {
  readonly input: number;
  readonly db: number;
}

/**
 * Where an audio interface listens: at the unit's inputs through Y cables, each input on a channel of its own, or in the room
 * with a measurement microphone, which hears everything the loudspeakers play.
 */
export type Listening = { readonly at: "inputs"; readonly wiring: readonly (number | undefined)[] } | { readonly at: "room"; readonly channel: number };

/** An input hears itself. An input that reaches an output on two ways counts with the louder one. */
export function signalPaths({ topology }: DeviceProfile, view: CanonicalState, { side, index }: StripRef): readonly SignalPath[] {
  if (side === "input") return [{ input: index, db: 0 }];
  const { sources, levels } = view[`matrix.${index}`] ?? {};
  const loudest = new Map<number, number>();
  for (const source of Array.isArray(sources) ? (sources as readonly number[]) : []) {
    const from = topology.routing.sources[source];
    if (from === undefined) continue;
    const level: unknown = Array.isArray(levels) ? levels[source] : undefined;
    const db = typeof level === "number" ? level : 0;
    for (const input of from.kind === "strip" ? [from.input] : from.of) loudest.set(input, Math.max(db, loudest.get(input) ?? -Infinity));
  }
  return [...loudest].map(([input, db]) => ({ input, db })).sort((a, b) => a.input - b.input);
}
