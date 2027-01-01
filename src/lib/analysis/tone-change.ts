/** How much a set of cuts changes the sound: third by third, because narrow cuts are hardly heard and wide, deep ones are. */

import { bandResponse } from "./response.ts";
import { THIRDS } from "./spectrum.ts";

export interface Cut {
  readonly frequency: number;
  readonly q: number;
  readonly gain: number;
}

export interface ToneChange {
  /** The third that loses most. */
  readonly strongestDb: number;
  readonly atHz: number;
}

export type Sound = "speech" | "music";
interface Limits {
  /** What lies outside carries nothing of this sound. */
  readonly lowHz: number;
  readonly highHz: number;
  /** No third loses more. */
  readonly thirdDb: number;
  /** All thirds together lose no more, on average. */
  readonly meanDb: number;
  /** Where less is allowed. */
  readonly tender?: { readonly lowHz: number; readonly highHz: number; readonly thirdDb: number };
}
/** Starting values, to be settled by ear. */
export const SOUND_LIMITS: Readonly<Record<Sound, Limits>> = {
  // intelligibility sits between 1 and 4 kHz
  speech: { lowHz: 150, highHz: 8200, thirdDb: -6, meanDb: -1, tender: { lowHz: 990, highHz: 4100, thirdDb: -3 } },
  music: { lowHz: 39, highHz: 16500, thirdDb: -3, meanDb: -0.5 },
};

const POINTS = Array.from({ length: 41 }, (_, n) => 2 ** ((n - 20) / 120));

/** Loss of power in each of the 31 thirds, in dB. */
function thirdsOf(cuts: readonly Cut[]): number[] {
  const responses = cuts.map(({ frequency, q, gain }) => bandResponse({ type: "peak", frequency, q, gain }));
  return THIRDS.map((centre) => {
    const powers = POINTS.map((ratio) => 10 ** (responses.reduce((sum, response) => sum + response(centre * ratio), 0) / 10));
    return 10 * Math.log10(powers.reduce((sum, power) => sum + power, 0) / powers.length);
  });
}

export function toneChange(cuts: readonly Cut[]): ToneChange {
  const thirds = thirdsOf(cuts);
  const strongestDb = Math.min(...thirds);
  return { strongestDb, atHz: THIRDS[thirds.indexOf(strongestDb)] ?? 0 };
}

/** Whether these cuts leave this kind of sound as it is, near enough. */
export function spares(cuts: readonly Cut[], sound: Sound): boolean {
  const { lowHz, highHz, thirdDb, meanDb, tender } = SOUND_LIMITS[sound];
  const heard = thirdsOf(cuts).flatMap((db, n) => {
    const hz = THIRDS[n] ?? 0;
    return hz >= lowHz && hz <= highHz ? [{ db, hz }] : [];
  });
  return heard.reduce((sum, { db }) => sum + db, 0) / heard.length >= meanDb
    && heard.every(({ db, hz }) => db >= (tender !== undefined && hz >= tender.lowHz && hz <= tender.highHz ? tender.thirdDb : thirdDb));
}
