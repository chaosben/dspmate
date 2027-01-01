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
  /** How much more gain than at the start, with a flat equalizer, makes it ring. So a unit whose filters are cleared stays quiet. */
  readonly marginDb: number;
  /** Time once around: microphone, unit, loudspeaker, air. */
  readonly loopMs: number;
}

/** Invented. */
export const DEMO_MODES: readonly Mode[] = [
  { input: 0, frequency: 6120, marginDb: 1.2, loopMs: 14 },
  { input: 0, frequency: 803, marginDb: 2.4, loopMs: 17 },
  { input: 0, frequency: 4140, marginDb: 2.8, loopMs: 12 },
  { input: 0, frequency: 317, marginDb: 3.3, loopMs: 21 },
  { input: 1, frequency: 1262, marginDb: 1.3, loopMs: 15 },
  { input: 1, frequency: 3377, marginDb: 2.2, loopMs: 13 },
];

export interface RoomOptions {
  readonly profile: DeviceProfile;
  readonly view: () => CanonicalState;
  /** What an input strip's filters do to a frequency, in dB. */
  readonly filters: (view: CanonicalState, input: number, frequency: number) => number;
  readonly modes?: readonly Mode[];
  /** Sounds that are there whatever the unit does. The channel after the inputs is the measurement microphone: what sounds beside it. */
  readonly extra?: (channel: number, seconds: number) => number;
  /** Milliseconds. */
  readonly now?: () => number;
  /** How long the room takes to fall silent (60 dB), as the measurement microphone hears it. */
  readonly reverbS?: number;
  readonly label?: string;
}

const RATE = 48000;
/** Where a loop's amplitude starts from, and where the mixer runs out of level. */
const [QUIET_DB, FULL_DB] = [-95, -3];
const BACKGROUND_DB = -48;
/** Gains are looked up this often. */
const STEP = 480;
/** What the measurement microphone hears of the room itself, below the programme at the inputs. */
const AMBIENT_DB = -30;
/** A page that slept does not catch up on all it missed. */
const LONGEST_GAP_S = 1;
const FADE_PER_DB = Math.LN10 / 20;

export interface Room extends SampleSource {
  /** Pulls the plug, for tests. */
  end(): void;
  /** Level of each mode's tone, for tests. */
  readonly tones: readonly number[];
}

/** Its channels are the unit's inputs in order, then the measurement microphone. */
export function openRoom({ profile, view, filters, modes = DEMO_MODES, extra, now = () => performance.now(), reverbS = 0.8, label = "" }: RoomOptions): Room {
  const inputs = profile.topology.inputs.length;
  const present = modes.filter(({ input }) => input < inputs);
  /** The loudest way from an input to any output, and the input's own gain. */
  const passed = (state: CanonicalState, input: number): number => {
    const ways = profile.topology.outputs.flatMap((_, output) => signalPaths(profile, state, { side: "output", index: output })
      .filter((path) => path.input === input)
      .map(({ db }) => db + gainOf(state, `out.${output}`)));
    return Math.max(-200, ...ways) + gainOf(state, `in.${input}`);
  };
  const amplification = (state: CanonicalState, { input, frequency }: Mode): number => passed(state, input) + filters(state, input, frequency);
  interface Gains {
    readonly state: CanonicalState;
    /** Beyond its limit, per mode. */
    readonly over: readonly number[];
    /** How much louder than at first the loudspeakers play an input's programme. */
    readonly played: readonly number[];
  }
  let known: Gains | undefined;
  /** Computed anew only when a setting has changed. */
  const gainsOf = (state: CanonicalState): Gains => {
    if (known?.state !== state) {
      known = {
        state,
        over: present.map((mode, n) => amplification(state, mode) - (threshold[n] ?? 0)),
        played: Array.from({ length: inputs }, (_, input) => 10 ** ((passed(state, input) - (atFirst[input] ?? 0)) / 20)),
      };
    }
    return known;
  };
  const first = view();
  const atFirst = Array.from({ length: inputs }, (_, input) => passed(first, input));
  const threshold = present.map(({ input, marginDb }) => (atFirst[input] ?? 0) + marginDb);
  const levels = present.map(() => QUIET_DB);
  /** The same tones as the measurement microphone hears them: with the unit's gain, and dying away with the room. */
  const inRoom = present.map(() => QUIET_DB);
  const programme = Array.from({ length: inputs }, () => 1);
  const phases = present.map(() => 0);
  const noise = Array.from({ length: inputs }, () => 0);
  const buffers = Array.from({ length: inputs + 1 }, () => new Float32Array(2 * LONGEST));
  const begun = now();
  let made = 0;
  let skipped = 0;
  let ended = false;
  let listeners: (() => void)[] = [];

  function step(): void {
    const { over, played } = gainsOf(view());
    const microphone = buffers[inputs] ?? new Float32Array(2 * LONGEST);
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
      const heardFrom = inRoom[n] ?? QUIET_DB;
      const heardTo = Math.max(QUIET_DB, to + (over[n] ?? 0) + mode.marginDb, heardFrom - (60 * STEP) / RATE / reverbS);
      inRoom[n] = heardTo;
      if (buffer === undefined || (from === QUIET_DB && to === QUIET_DB && heardFrom === QUIET_DB && heardTo === QUIET_DB)) return;
      const turn = (2 * Math.PI * mode.frequency) / RATE;
      let phase = phases[n] ?? 0;
      let amplitude = Math.exp(from * FADE_PER_DB);
      const factor = Math.exp(((to - from) / STEP) * FADE_PER_DB);
      let heard = Math.exp(heardFrom * FADE_PER_DB);
      const heardFactor = Math.exp(((heardTo - heardFrom) / STEP) * FADE_PER_DB);
      for (let k = 0; k < STEP; k += 1) {
        buffer[start + k] = (buffer[start + k] ?? 0) + amplitude * Math.sin(phase);
        microphone[start + k] = (microphone[start + k] ?? 0) + heard * Math.sin(phase);
        heard *= heardFactor;
        phase += turn;
        amplitude *= factor;
      }
      phases[n] = phase % (2 * Math.PI);
    });
    const ambient = 10 ** (AMBIENT_DB / 20);
    buffers.forEach((buffer, channel) => {
      if (buffer === microphone) {
        if (extra !== undefined) for (let k = 0; k < STEP; k += 1) buffer[start + k] = (buffer[start + k] ?? 0) + extra(channel, (made + k) / RATE);
        return;
      }
      const loud = 10 ** ((BACKGROUND_DB + demoProgramme(channel, seconds)) / 20);
      let last = noise[channel] ?? 0;
      const [before, after] = [programme[channel] ?? 1, played[channel] ?? 1];
      for (let k = 0; k < STEP; k += 1) {
        // falls towards the treble like most programme does
        last = 0.93 * last + 0.37 * (2 * Math.random() - 1);
        const sound = loud * last + (extra?.(channel, (made + k) / RATE) ?? 0) + 1e-5 * (Math.random() - 0.5);
        buffer[start + k] = (buffer[start + k] ?? 0) + sound;
        // a jump in gain would click
        const gain = before + ((after - before) * k) / STEP;
        microphone[start + k] = (microphone[start + k] ?? 0) + gain * sound + ambient * loud * last;
      }
      programme[channel] = after;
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
    channelCount: inputs + 1,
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
