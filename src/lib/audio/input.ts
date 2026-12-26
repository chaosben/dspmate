/**
 * An audio interface's input as raw samples. The browser's voice processing is switched off; whether it
 * really is off is not taken from the browser's word but measured (analysis/level.ts, `judgeSteadiness`).
 */

import { levelOf, strongestFrequency, type Reading } from "../analysis/level.ts";
import { LONGEST, type SampleSource } from "../analysis/source.ts";

export interface AudioInput extends SampleSource {
  /** What the browser says it applied — kept for the report. */
  readonly settings: MediaTrackSettings;
  /** The newest window of each channel. */
  read(): readonly Reading[];
}

const FFT_SIZE = LONGEST;
/** More than any interface has: the browser settles for what is there. */
const ALL_CHANNELS = 32;

export interface AudioDevices {
  readonly inputs: readonly MediaDeviceInfo[];
  readonly outputs: readonly MediaDeviceInfo[];
}

/** Empty until the user has allowed audio once: before that the browser names no device. */
export async function listAudioDevices(): Promise<AudioDevices> {
  const devices = await navigator.mediaDevices.enumerateDevices();
  const named = (kind: MediaDeviceKind): MediaDeviceInfo[] => devices.filter((device) => device.kind === kind && device.deviceId !== "" && device.label !== "");
  return { inputs: named("audioinput"), outputs: named("audiooutput") };
}

/** Asks for the permission alone, so that the right input can be chosen before anything is opened for use. */
export async function allowAudio(): Promise<AudioDevices> {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  try {
    return await listAudioDevices();
  } finally {
    for (const track of stream.getTracks()) track.stop();
  }
}

export async function openAudioInput(deviceId: string | undefined): Promise<AudioInput> {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: {
      ...(deviceId === undefined ? {} : { deviceId: { exact: deviceId } }),
      echoCancellation: false,
      noiseSuppression: false,
      autoGainControl: false,
      channelCount: { ideal: ALL_CHANNELS },
    },
  });
  const [track] = stream.getAudioTracks();
  if (track === undefined) throw new Error("the browser returned a stream without an audio track");
  const settings = track.getSettings();
  const context = new AudioContext(settings.sampleRate === undefined ? {} : { sampleRate: settings.sampleRate });
  await context.resume();
  const source = context.createMediaStreamSource(stream);
  const channelCount = settings.channelCount ?? source.channelCount;
  const splitter = context.createChannelSplitter(channelCount);
  source.connect(splitter);
  const channels = Array.from({ length: channelCount }, (_, channel) => {
    const analyser = context.createAnalyser();
    analyser.fftSize = FFT_SIZE;
    analyser.smoothingTimeConstant = 0;
    splitter.connect(analyser, channel);
    return { analyser, samples: new Float32Array(FFT_SIZE), spectrum: new Float32Array(FFT_SIZE / 2) };
  });

  return {
    settings,
    label: track.label,
    channelCount,
    sampleRate: context.sampleRate,
    read: () =>
      channels.map(({ analyser, samples, spectrum }) => {
        analyser.getFloatTimeDomainData(samples);
        analyser.getFloatFrequencyData(spectrum);
        return { ...levelOf(samples), frequencyHz: strongestFrequency(spectrum, context.sampleRate) };
      }),
    newest(channel, length) {
      const at = channels[channel];
      if (at === undefined) throw new RangeError(`there is no channel ${channel + 1}`);
      // a shorter array would get the oldest samples of the window, not the newest
      at.analyser.getFloatTimeDomainData(at.samples);
      return at.samples.subarray(FFT_SIZE - length);
    },
    get time() {
      return context.currentTime;
    },
    onEnded: (listener) => track.addEventListener("ended", listener, { once: true }),
    async close() {
      track.stop();
      await context.close();
    },
  };
}
