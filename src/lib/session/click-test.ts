/**
 * Does the unit click when a value changes? Changes one value at a time while a steady tone runs through the
 * first input and the first output, and has the caller record and judge every change.
 */

import type { BlockChange, BlockValues, CanonicalState } from "../catalogue/index.ts";
import type { Disturbance } from "../analysis/disturbance.ts";
import { settled } from "./acceptance.ts";
import type { DeviceSession } from "./device-session.ts";

export interface ClickCase {
  readonly name: string;
  readonly path: string;
  /** Set before the first change, e.g. a band's frequency. */
  readonly prepare?: BlockValues;
  /** The values the case goes back and forth between; none: the undisturbed tone, for comparison. */
  readonly between?: readonly [BlockValues, BlockValues];
}
export interface ClickResult {
  readonly name: string;
  /** The change the session took or refused. */
  readonly problem?: string;
  readonly takes: readonly Disturbance[];
}

const BAND = { frequency: 1000, q: 10, gain: 0, bypassed: false } as const;

/** The tone sits at 1 kHz, right where the test band is: the worst case for an equalizer. */
export const CLICK_CASES: readonly ClickCase[] = [
  { name: "nothing", path: "out.0.gain" },
  { name: "output gain, 0.5 dB", path: "out.0.gain", between: [{ gain: 0 }, { gain: -0.5 }] },
  { name: "output gain, 1 dB", path: "out.0.gain", between: [{ gain: 0 }, { gain: -1 }] },
  { name: "output gain, 6 dB", path: "out.0.gain", between: [{ gain: 0 }, { gain: -6 }] },
  { name: "input gain, 6 dB", path: "in.0.gain", between: [{ gain: 0 }, { gain: -6 }] },
  { name: "band gain, 1 dB", path: "in.0.peq.0", prepare: BAND, between: [{ gain: 0 }, { gain: -1 }] },
  { name: "band gain, 3 dB", path: "in.0.peq.0", prepare: BAND, between: [{ gain: 0 }, { gain: -3 }] },
  { name: "band gain, 12 dB", path: "in.0.peq.0", prepare: BAND, between: [{ gain: 0 }, { gain: -12 }] },
  { name: "flat band moved, 500 Hz to 1 kHz", path: "in.0.peq.0", prepare: BAND, between: [{ frequency: 1000 }, { frequency: 500 }] },
  { name: "band bypass at -12 dB", path: "in.0.peq.0", prepare: { ...BAND, gain: -12 }, between: [{ bypassed: false }, { bypassed: true }] },
  { name: "output polarity", path: "out.0.polarity", between: [{ polarity: "normal" }, { polarity: "inverted" }] },
  { name: "output mute", path: "out.0.mute", between: [{ muted: false }, { muted: true }] },
];

export interface ClickTestRequest {
  readonly session: DeviceSession;
  /** Records a stretch of the tone, calls `change` in the middle of it, and judges what came. */
  readonly judge: (change: () => void) => Promise<Disturbance>;
  readonly signal: AbortSignal;
  readonly onResult: (result: ClickResult, done: number, total: number) => void;
  /** Back and forth, each; a jump is only as loud as the tone is high at that moment, so one take says little. */
  readonly rounds?: number;
}

/** Resolves to whether the unit holds at the end what it held at the start, as read back from it. */
export async function runClickTest({ session, judge, signal, onResult, rounds = 4 }: ClickTestRequest): Promise<boolean> {
  await settled(session);
  const start = structuredClone(session.view) as CanonicalState;
  const put = async (path: string, values: BlockValues): Promise<void> => {
    const outcome = session.change([{ path, values }] satisfies BlockChange[]);
    if (!outcome.ok) throw new Error(outcome.error.message);
    await settled(session);
  };
  const writable = ({ path, between }: ClickCase): boolean =>
    between === undefined || between.every((values) => Object.keys(values).every((field) => session.coverage[path]?.[field] === "write"));
  const cases = CLICK_CASES.filter(writable);
  try {
    for (const [index, { name, path, prepare, between }] of cases.entries()) {
      if (signal.aborted) break;
      const takes: Disturbance[] = [];
      let problem: string | undefined;
      try {
        if (between !== undefined) await put(path, { ...prepare, ...between[0] });
        for (let take = 0; take < rounds * 2 && !signal.aborted; take += 1) {
          const values = between?.[take % 2 === 0 ? 1 : 0];
          takes.push(
            await judge(() => {
              if (values === undefined) return;
              const outcome = session.change([{ path, values }]);
              if (!outcome.ok) problem = outcome.error.message;
            }),
          );
          await settled(session);
        }
      } finally {
        session.restore(start);
        await settled(session);
      }
      onResult({ name, takes, ...(problem === undefined ? {} : { problem }) }, index + 1, cases.length);
    }
  } finally {
    session.restore(start);
    await settled(session);
  }
  session.refresh();
  await settled(session);
  return JSON.stringify(session.view) === JSON.stringify(start);
}
