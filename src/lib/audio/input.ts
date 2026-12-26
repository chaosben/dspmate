/**
 * An audio interface's input as raw samples. The browser's voice processing is switched off; whether it
 * really is off is not taken from the browser's word but measured (analysis/level.ts, `judgeSteadiness`).
 */

import { levelOf, strongestFrequency, type Reading } from "../analysis/level.ts";

export interface AudioInput {
  /** What the browser says it applied — kept for the report. */
  readonly settings: MediaTrackSettings;
  readonly label: string;
  readonly channelCount: number;
  readonly sampleRate: number;
  /** The newest window of each channel. */
  read(): readonly Reading[];
  onEnded(listener: () => void): void;
  close(): Promise<void>;
}

const FFT_SIZE = 16384;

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
      channelCount: { ideal: 2 },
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
    onEnded: (listener) => track.addEventListener("ended", listener, { once: true }),
    async close() {
      track.stop();
      await context.close();
    },
  };
}
