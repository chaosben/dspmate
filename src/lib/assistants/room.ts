/**
 * A room that exists only in the demo and in tests: microphones, a mixer and loudspeakers around the unit. Each
 * frequency it favours grows or dies away depending on how much the unit amplifies it, as real feedback does.
 */

import type { CanonicalState } from "../catalogue/index.ts";
import { LONGEST, type SampleSource } from "../analysis/source.ts";
import type { DeviceProfile } from "../profiles/types.ts";
import { demoProgramme } from "../session/demo.ts";
import { signalPaths } from "./signal-path.ts";

export interface Mode {
  readonly input: number;
  readonly frequency: number;
  /** How much more gain than at the start makes it ring. */
  readonly marginDb: number;
  /** Time once around: microphone, unit, loudspeaker, air. */
  readonly loopMs: number;
}

/** Invented. */
export const DEMO_MODES: readonly Mode[] = [
  { input: 0, frequency: 2517, marginDb: 1.6, loopMs: 14 },
  { input: 0, frequency: 803, marginDb: 2.9, loopMs: 17 },
  { input: 0, frequency: 4140, marginDb: 4.2, loopMs: 12 },
  { input: 0, frequency: 317, marginDb: 5.4, loopMs: 21 },
  { input: 1, frequency: 1262, marginDb: 2.2, loopMs: 15 },
  { input: 1, frequency: 3377, marginDb: 4.8, loopMs: 13 },
];

export interface RoomOptions {
  readonly profile: DeviceProfile;
  readonly view: () => CanonicalState;
  /** What an input strip's filters do to a frequency, in dB. */
  readonly filters: (view: CanonicalState, input: number, frequency: number) => number;
  readonly modes?: readonly Mode[];
  /** Sounds that are there whatever the unit does. */
  readonly extra?: (channel: number, seconds: number) => number;
  /** Milliseconds. */
  readonly now?: () => number;
  readonly label?: string;
}

const RATE = 48000;
/** Where a loop's amplitude starts from, and where the mixer runs out of level. */
const [QUIET_DB, FULL_DB] = [-95, -3];
const BACKGROUND_DB = -48;
/** Gains are looked up this often. */
const STEP = 480;
/** A page that slept does not catch up on all it missed. */
const LONGEST_GAP_S = 1;
const FADE_PER_DB = Math.LN10 / 20;

export interface Room extends SampleSource {
  /** Pulls the plug, for tests. */
  end(): void;
  /** Level of each mode's tone, for tests. */
  readonly tones: readonly number[];
}

export function openRoom({ profile, view, filters, modes = DEMO_MODES, extra, now = () => performance.now(), label = "" }: RoomOptions): Room {
  const inputs = profile.topology.inputs.length;
  const present = modes.filter(({ input }) => input < inputs);
  /** The loudest way from an input to any output, and the input's own part. */
  const amplification = (state: CanonicalState, { input, frequency }: Mode): number => {
    const ways = profile.topology.outputs.flatMap((_, output) => signalPaths(profile, state, { side: "output", index: output })
      .filter((path) => path.input === input)
      .map(({ db }) => db + gainOf(state, `out.${output}`)));
    return Math.max(-200, ...ways) + gainOf(state, `in.${input}`) + filters(state, input, frequency);
  };
  let known: { readonly state: CanonicalState; readonly over: readonly number[] } | undefined;
  /** Beyond its limit, per mode; computed anew only when a setting has changed. */
  const excess = (state: CanonicalState): readonly number[] => {
    if (known?.state !== state) known = { state, over: present.map((mode, n) => amplification(state, mode) - (threshold[n] ?? 0)) };
    return known.over;
  };
  const first = view();
  const threshold = present.map((mode) => amplification(first, mode) + mode.marginDb);
  const levels = present.map(() => QUIET_DB);
  const phases = present.map(() => 0);
  const noise = Array.from({ length: inputs }, () => 0);
  const buffers = Array.from({ length: inputs }, () => new Float32Array(2 * LONGEST));
  const begun = now();
  let made = 0;
  let skipped = 0;
  let ended = false;
  let listeners: (() => void)[] = [];

  function step(): void {
    const over = excess(view());
    const seconds = Date.now() / 1000;
    const start = 2 * LONGEST - STEP;
    for (const buffer of buffers) {
      buffer.copyWithin(0, STEP);
      buffer.fill(0, start);
    }
    present.forEach((mode, n) => {
      const from = levels[n] ?? QUIET_DB;
      const to = Math.min(FULL_DB, Math.max(QUIET_DB, from + ((over[n] ?? 0) * STEP * 1000) / RATE / mode.loopMs));
      levels[n] = to;
      const buffer = buffers[mode.input];
      if (buffer === undefined || (from === QUIET_DB && to === QUIET_DB)) return;
      const turn = (2 * Math.PI * mode.frequency) / RATE;
      let phase = phases[n] ?? 0;
      let amplitude = Math.exp(from * FADE_PER_DB);
      const factor = Math.exp(((to - from) / STEP) * FADE_PER_DB);
      for (let k = 0; k < STEP; k += 1) {
        buffer[start + k] = (buffer[start + k] ?? 0) + amplitude * Math.sin(phase);
        phase += turn;
        amplitude *= factor;
      }
      phases[n] = phase % (2 * Math.PI);
    });
    buffers.forEach((buffer, channel) => {
      const loud = 10 ** ((BACKGROUND_DB + demoProgramme(channel, seconds)) / 20);
      let last = noise[channel] ?? 0;
      for (let k = 0; k < STEP; k += 1) {
        // falls towards the treble like most programme does
        last = 0.93 * last + 0.37 * (2 * Math.random() - 1);
        buffer[start + k] = (buffer[start + k] ?? 0) + loud * last + (extra?.(channel, (made + k) / RATE) ?? 0) + 1e-5 * (Math.random() - 0.5);
      }
      noise[channel] = last;
    });
    made += STEP;
  }
  function catchUp(): void {
    if (ended) return;
    let due = ((now() - begun) / 1000) * RATE - skipped;
    if (due - made > LONGEST_GAP_S * RATE) {
      const missed = due - made - LONGEST_GAP_S * RATE;
      skipped += missed;
      due -= missed;
    }
    while (made + STEP <= due) step();
  }

  return {
    label,
    channelCount: inputs,
    sampleRate: RATE,
    newest(channel, length) {
      catchUp();
      const buffer = buffers[channel];
      if (buffer === undefined) throw new RangeError(`there is no channel ${channel + 1}`);
      return buffer.subarray(2 * LONGEST - length);
    },
    get time() {
      catchUp();
      return made / RATE;
    },
    get tones() {
      return levels;
    },
    onEnded: (listener) => void (listeners = [...listeners, listener]),
    end() {
      ended = true;
      for (const listener of listeners) listener();
    },
    async close() {
      ended = true;
      listeners = [];
    },
  };
}

function gainOf(state: CanonicalState, strip: string): number {
  const gain = state[`${strip}.gain`]?.["gain"];
  return state[`${strip}.mute`]?.["muted"] === true ? -200 : typeof gain === "number" ? gain : 0;
}
