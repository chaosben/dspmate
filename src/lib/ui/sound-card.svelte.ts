/** The audio interface, as the components see it: where it listens, which channel carries what, and live spectra. */

import type { CanonicalState } from "../catalogue/index.ts";
import { isQuiet, judgeGain, levelOf, type GainVerdict } from "../analysis/level.ts";
import { windowLength, type SampleSource } from "../analysis/source.ts";
import { mixed, SpectrumAnalyser, type Spectrum } from "../analysis/spectrum.ts";
import { openRoom } from "../assistants/room.ts";
import type { Listening, SignalPath } from "../assistants/signal-path.ts";
import { allowAudio, listAudioDevices, openAudioInput } from "../audio/input.ts";
import { device } from "./device.svelte.ts";
import { locale, remember, remembered } from "./locale.svelte.ts";
import { curveParts } from "./strip-view.ts";

const FRAME_MS = 40;
/** Long enough to tell 3 Hz apart, short enough to look live. */
const WINDOW_S = 0.34;
const LEVEL_S = 0.17;
/** Levels are read every third frame; the gain is judged by the last five seconds. */
const LEVEL_FRAMES = 3;
const JUDGED_READINGS = Math.round(5000 / (LEVEL_FRAMES * FRAME_MS));
const DEVICE_KEY = "soundcard";
const WAY_KEY = "listening";
/** Stands for the simulated room in the device list of the demo. */
export const ROOM_ID = "room";

export type SpectrumStyle = "fine" | "thirds";
/** Y cables at the inputs, or a measurement microphone in the room. Never both: they need phantom power set differently. */
export type Way = "cable" | "microphone";

/** What an input's filters do to a frequency, by the same formulas as the curve on screen. */
function filtersOf(view: CanonicalState, input: number, frequency: number): number {
  const strip = device.profile?.topology.inputs[input];
  return strip === undefined ? 0 : curveParts(strip, view, `in.${input}`).reduce((sum, part) => sum + part.response(frequency), 0);
}

class SoundCard {
  readonly available = "mediaDevices" in navigator;
  devices = $state.raw<readonly MediaDeviceInfo[]>([]);
  deviceId = $state(remembered(DEVICE_KEY) ?? "");
  source = $state.raw<SampleSource | undefined>(undefined);
  opening = $state(false);
  problem = $state<string | undefined>(undefined);
  /** Per input of the unit: the channel that carries its signal. */
  wiring = $state.raw<readonly (number | undefined)[]>([]);
  way = $state<Way>(remembered(WAY_KEY) === "microphone" ? "microphone" : "cable");
  /** The channel of the measurement microphone. */
  microphone = $state(0);
  readonly listening: Listening = $derived(this.way === "microphone" ? { at: "room", channel: this.microphone } : { at: "inputs", wiring: this.wiring });
  /** Per channel. */
  levels = $state.raw<readonly number[]>([]);
  gains = $state.raw<readonly GainVerdict[]>([]);
  /** Per channel: nothing plays and nobody speaks. */
  quiet = $state.raw<readonly boolean[]>([]);
  style = $state<SpectrumStyle>(remembered("spectrum") === "thirds" ? "thirds" : "fine");

  #analyser: SpectrumAnalyser | undefined;
  #spectra = new Map<number, Spectrum>();
  readonly #frames = new Set<() => void>();
  #ticker: ReturnType<typeof setInterval> | undefined;
  #turn = 0;
  #readings: ReturnType<typeof levelOf>[][] = [];

  async list(): Promise<void> {
    if (this.available) this.devices = (await listAudioDevices()).inputs;
    if (device.demo && !this.devices.some(({ deviceId }) => deviceId === this.deviceId)) this.deviceId = ROOM_ID;
  }

  /** Asks for the browser's permission first where it is missing: only then the devices have names. */
  async open(): Promise<void> {
    if (this.source !== undefined || this.opening) return;
    this.opening = true;
    this.problem = undefined;
    try {
      if (device.demo && (this.deviceId === ROOM_ID || !this.devices.some(({ deviceId }) => deviceId === this.deviceId))) {
        const { profile } = device;
        if (profile === undefined) return;
        this.deviceId = ROOM_ID;
        this.#use(openRoom({ profile, view: () => device.view, filters: filtersOf, label: locale.t("room") }));
        return;
      }
      if (this.devices.length === 0) this.devices = (await allowAudio()).inputs;
      const known = this.devices.some(({ deviceId }) => deviceId === this.deviceId);
      // with several to choose from the user chooses, not the browser
      if (!known && this.devices.length > 1) return;
      const input = await openAudioInput(known ? this.deviceId : this.devices[0]?.deviceId);
      if (device.profile === undefined) {
        await input.close();
        return;
      }
      this.deviceId = input.settings.deviceId ?? this.deviceId;
      remember(DEVICE_KEY, this.deviceId);
      this.#use(input);
    } catch (error) {
      this.problem = error instanceof DOMException && error.name === "NotAllowedError" ? locale.t("audioDenied") : error instanceof Error ? error.message : String(error);
    } finally {
      this.opening = false;
    }
  }

  #use(source: SampleSource): void {
    source.onEnded(() => {
      if (this.source !== source) return;
      void this.close();
      this.problem = locale.t("audioLost");
      device.tell(locale.t("audioLost"), "error");
    });
    this.source = source;
    this.#analyser = new SpectrumAnalyser(windowLength(WINDOW_S, source.sampleRate));
    this.wiring = this.#remembered(source);
    this.microphone = this.#rememberedMicrophone(source);
    this.#readings = Array.from({ length: source.channelCount }, () => []);
    this.#ticker = setInterval(() => this.#tick(), FRAME_MS);
  }

  async close(): Promise<void> {
    clearInterval(this.#ticker);
    const { source } = this;
    this.source = undefined;
    this.levels = [];
    this.gains = [];
    this.quiet = [];
    this.#spectra.clear();
    await source?.close();
  }

  /** The other way needs other cables and another phantom power, so the interface is closed until the user opens it again. */
  async listenBy(way: Way): Promise<void> {
    if (way === this.way) return;
    this.way = way;
    remember(WAY_KEY, way);
    await this.close();
  }

  // --- assignment ---------------------------------------------------------------------------------

  #key = (source: SampleSource): string => `wiring.${source.label}.${device.profile?.identity.model ?? ""}`;
  /** One channel after the other unless the user has chosen otherwise for this interface and this model. */
  #remembered(source: SampleSource): readonly (number | undefined)[] {
    const inputs = device.profile?.topology.inputs ?? [];
    const stored = remembered(this.#key(source))?.split(",");
    return inputs.map((_, n) => {
      const channel = stored?.length === inputs.length ? (/^\d+$/.test(stored[n] ?? "") ? Number(stored[n]) : undefined) : n;
      return channel !== undefined && channel < source.channelCount ? channel : undefined;
    });
  }
  assign(wiring: readonly (number | undefined)[]): void {
    this.wiring = wiring;
    if (this.source !== undefined) remember(this.#key(this.source), wiring.map((channel) => channel ?? "-").join(","));
  }

  #microphoneKey = (source: SampleSource): string => `microphone.${source.label}`;
  /** The simulated room has its microphone behind the inputs; elsewhere the first channel is as good a guess as any. */
  #rememberedMicrophone(source: SampleSource): number {
    const stored = Number(remembered(this.#microphoneKey(source)) ?? NaN);
    return Number.isInteger(stored) && stored >= 0 && stored < source.channelCount ? stored : this.deviceId === ROOM_ID ? source.channelCount - 1 : 0;
  }
  assignMicrophone(channel: number): void {
    this.microphone = channel;
    if (this.source !== undefined) remember(this.#microphoneKey(this.source), String(channel));
  }
  /** The channel on which an input of the unit is heard. */
  channelOf = (input: number): number | undefined => (this.source === undefined ? undefined : this.way === "microphone" ? this.microphone : this.wiring[input]);

  // --- live signal --------------------------------------------------------------------------------

  #tick(): void {
    const { source } = this;
    if (source === undefined) return;
    this.#spectra.clear();
    this.#turn += 1;
    if (this.#turn % LEVEL_FRAMES === 0) {
      const now = this.#readings.map((_, channel) => levelOf(source.newest(channel, windowLength(LEVEL_S, source.sampleRate))));
      this.#readings = this.#readings.map((readings, channel) => [...readings, now[channel] ?? { rmsDb: -Infinity, peakDb: -Infinity }].slice(-JUDGED_READINGS));
      this.levels = now.map(({ rmsDb }) => rmsDb);
      this.gains = this.#readings.map(judgeGain);
      this.quiet = this.#readings.map(isQuiet);
    }
    for (const draw of this.#frames) draw();
  }

  /** Calls `draw` for every new frame until the returned function is called. */
  onFrame(draw: () => void): () => void {
    this.#frames.add(draw);
    return () => void this.#frames.delete(draw);
  }

  /** What arrives in front of the unit on these ways, added up, or what the room hears. Computed once per frame and channel. */
  spectrum(paths: readonly SignalPath[]): Spectrum | undefined {
    const { source } = this;
    if (source === undefined) return undefined;
    if (this.way === "microphone") return this.#spectrumOf(source, this.microphone);
    return mixed(paths.flatMap(({ input, db }) => {
      const channel = this.wiring[input];
      const spectrum = channel === undefined ? undefined : this.#spectrumOf(source, channel);
      return spectrum === undefined ? [] : [{ spectrum, db }];
    }));
  }
  #spectrumOf(source: SampleSource, channel: number): Spectrum | undefined {
    const spectrum = this.#spectra.get(channel) ?? this.#analyser?.analyse(source.newest(channel, this.#analyser.length), source.sampleRate);
    if (spectrum !== undefined) this.#spectra.set(channel, spectrum);
    return spectrum;
  }
  /** Whether there is a live signal to show for these ways. */
  hears = (paths: readonly SignalPath[]): boolean => paths.some(({ input }) => this.channelOf(input) !== undefined) || (this.source !== undefined && this.way === "microphone");

  show(style: SpectrumStyle): void {
    this.style = style;
    remember("spectrum", style);
  }
}

export const soundCard = new SoundCard();
