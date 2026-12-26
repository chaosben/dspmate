/** The audio interface on the Y cable, as the components see it: which channel carries which input, and live spectra. */

import type { CanonicalState } from "../catalogue/index.ts";
import { matchChannels, type InputMatch, type MatchRecord } from "../analysis/channel-match.ts";
import { levelOf } from "../analysis/level.ts";
import { windowLength, type SampleSource } from "../analysis/source.ts";
import { mixed, SpectrumAnalyser, type Spectrum } from "../analysis/spectrum.ts";
import { openRoom } from "../assistants/room.ts";
import type { SignalPath } from "../assistants/signal-path.ts";
import { allowAudio, listAudioDevices, openAudioInput } from "../audio/input.ts";
import { device } from "./device.svelte.ts";
import { locale, remember, remembered } from "./locale.svelte.ts";
import { curveParts } from "./strip-view.ts";

const FRAME_MS = 40;
/** Long enough to tell 3 Hz apart, short enough to look live. */
const WINDOW_S = 0.34;
const LEVEL_S = 0.17;
const CHECK_MS = 10_000;
const DEVICE_KEY = "soundcard";
/** Stands for the simulated room in the device list of the demo. */
export const ROOM_ID = "room";

export type SpectrumStyle = "fine" | "thirds";
export type CheckResult = { readonly kind: "fits" | "silent" | "alike" | "none" } | { readonly kind: "other"; readonly wiring: readonly (number | undefined)[] };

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
  /** Per channel, for the assignment window. */
  levels = $state.raw<readonly number[]>([]);
  checking = $state(false);
  result = $state.raw<CheckResult | undefined>(undefined);
  style = $state<SpectrumStyle>(remembered("spectrum") === "thirds" ? "thirds" : "fine");

  #analyser: SpectrumAnalyser | undefined;
  #spectra = new Map<number, Spectrum>();
  readonly #frames = new Set<() => void>();
  #ticker: ReturnType<typeof setInterval> | undefined;
  #turn = 0;
  #record: { readonly until: number; seen: unknown; readonly records: MatchRecord[] } | undefined;

  async list(): Promise<void> {
    if (this.available) this.devices = (await listAudioDevices()).inputs;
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
    this.#ticker = setInterval(() => this.#tick(), FRAME_MS);
  }

  async close(): Promise<void> {
    clearInterval(this.#ticker);
    const { source } = this;
    this.source = undefined;
    this.checking = false;
    this.#record = undefined;
    this.result = undefined;
    this.levels = [];
    this.#spectra.clear();
    await source?.close();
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
    this.result = undefined;
    if (this.source !== undefined) remember(this.#key(this.source), wiring.map((channel) => channel ?? "-").join(","));
  }

  /** Compares how the levels move here and at the unit's own meters. */
  check(): void {
    if (this.source === undefined) return;
    this.result = undefined;
    this.checking = true;
    this.#record = { until: performance.now() + CHECK_MS, seen: device.meters, records: [] };
  }
  #checkOn({ until, records }: { readonly until: number; readonly records: readonly MatchRecord[] }): void {
    if (performance.now() < until) return;
    this.#record = undefined;
    this.checking = false;
    this.result = this.#judged(matchChannels(records));
  }
  #judged(matches: readonly InputMatch[]): CheckResult {
    const found = matches.map((match) => (match.kind === "found" ? match.channel : undefined));
    if (found.some((channel, n) => channel !== undefined && channel !== this.wiring[n])) {
      // a channel that is taken now cannot stay with its former input
      return { kind: "other", wiring: found.map((channel, n) => channel ?? (found.includes(this.wiring[n]) ? undefined : this.wiring[n])) };
    }
    // an input nobody has connected needs no signal
    const doubtful = matches.filter((match, n) => this.wiring[n] !== undefined && match.kind !== "found");
    const [first] = doubtful;
    return first === undefined && found.some((channel) => channel !== undefined) ? { kind: "fits" } : { kind: first?.kind === "alike" || first?.kind === "none" ? first.kind : "silent" };
  }

  // --- live signal --------------------------------------------------------------------------------

  #tick(): void {
    const { source } = this;
    if (source === undefined) return;
    this.#spectra.clear();
    this.#turn += 1;
    const record = this.#record;
    if (record !== undefined && record.seen !== device.meters) {
      record.seen = device.meters;
      record.records.push({ channels: this.#levelsNow(source), inputs: device.meters.levels.slice(0, this.wiring.length) });
    }
    if (record !== undefined) this.#checkOn(record);
    if (this.#turn % 3 === 0) this.levels = this.#levelsNow(source);
    for (const draw of this.#frames) draw();
  }
  #levelsNow = (source: SampleSource): number[] =>
    Array.from({ length: source.channelCount }, (_, channel) => levelOf(source.newest(channel, windowLength(LEVEL_S, source.sampleRate))).rmsDb);

  /** Calls `draw` for every new frame until the returned function is called. */
  onFrame(draw: () => void): () => void {
    this.#frames.add(draw);
    return () => void this.#frames.delete(draw);
  }

  /** What arrives in front of the unit on these ways, added up. Computed once per frame and channel. */
  spectrum(paths: readonly SignalPath[]): Spectrum | undefined {
    const { source } = this;
    if (source === undefined) return undefined;
    return mixed(paths.flatMap(({ input, db }) => {
      const channel = this.wiring[input];
      if (channel === undefined || this.#analyser === undefined) return [];
      const spectrum = this.#spectra.get(channel) ?? this.#analyser.analyse(source.newest(channel, this.#analyser.length), source.sampleRate);
      this.#spectra.set(channel, spectrum);
      return [{ spectrum, db }];
    }));
  }
  /** Whether any of these inputs is connected to the interface. */
  hears = (paths: readonly SignalPath[]): boolean => this.source !== undefined && paths.some(({ input }) => this.wiring[input] !== undefined);

  show(style: SpectrumStyle): void {
    this.style = style;
    remember("spectrum", style);
  }
}

export const soundCard = new SoundCard();
