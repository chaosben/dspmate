/** Which channel of the audio interface carries which input of the unit, told by how the levels move. */

export interface MatchRecord {
  /** Level per channel of the audio interface, in dB. */
  readonly channels: readonly number[];
  /** Level per input as the unit's own meters show it; `null`: no signal. */
  readonly inputs: readonly (number | null | undefined)[];
}

/** `silent`: hardly anything to compare. `alike`: several channels fit equally well. `none`: no channel fits. */
export type InputMatch = { readonly kind: "found"; readonly channel: number } | { readonly kind: "silent" | "alike" | "none" };

/** Chosen for this check, not measured on any unit. */
export const MATCH_LIMITS = { records: 12, movementDb: 2, likeness: 0.7, lead: 0.15, floorDb: -80 } as const;

const mean = (values: readonly number[]): number => values.reduce((sum, value) => sum + value, 0) / values.length;
const spread = (values: readonly number[]): number => {
  const middle = mean(values);
  return Math.sqrt(mean(values.map((value) => (value - middle) ** 2)));
};

/** Pearson's correlation: 1 when both move alike, whatever their scales are. */
function likeness(a: readonly number[], b: readonly number[]): number {
  const [ma, mb, sa, sb] = [mean(a), mean(b), spread(a), spread(b)];
  return sa === 0 || sb === 0 ? 0 : mean(a.map((value, n) => (value - ma) * ((b[n] ?? mb) - mb))) / (sa * sb);
}

/** One verdict per input. The unit's meter may trail the audio by a record. */
export function matchChannels(records: readonly MatchRecord[]): InputMatch[] {
  const { records: least, movementDb, likeness: enough, lead, floorDb } = MATCH_LIMITS;
  return (records[0]?.inputs ?? []).map((_, input): InputMatch => {
    const channelCount = records[0]?.channels.length ?? 0;
    const heard = records.map(({ inputs }) => inputs[input]);
    const scores = Array.from({ length: channelCount }, (_, channel) => {
      const lags = [0, 1].map((lag) => {
        const pairs = heard.flatMap((level, n) => {
          const audio = records[n - lag]?.channels[channel];
          return typeof level === "number" && audio !== undefined && audio > floorDb ? [[audio, level] as const] : [];
        });
        const [audio, unit] = [pairs.map(([a]) => a), pairs.map(([, b]) => b)];
        return pairs.length < least || spread(unit) < movementDb || spread(audio) < movementDb ? undefined : likeness(audio, unit);
      });
      const usable = lags.filter((score) => score !== undefined);
      return usable.length === 0 ? undefined : Math.max(...usable);
    });
    const ranked = scores.flatMap((score, channel) => (score === undefined ? [] : [{ score, channel }])).sort((a, b) => b.score - a.score);
    const [best, second] = ranked;
    if (best === undefined) return { kind: "silent" };
    if (best.score < enough) return { kind: "none" };
    return second !== undefined && best.score - second.score < lead ? { kind: "alike" } : { kind: "found", channel: best.channel };
  });
}
