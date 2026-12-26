/**
 * Plays a tone on one output and records one input at the same time, on one clock. For bench tests with the
 * DSP between the two. Unlike `input.ts` it hands out every sample, without gaps.
 */

export interface Loopback {
  /** What the browser says it applied — kept for the report. */
  readonly settings: MediaTrackSettings;
  readonly label: string;
  readonly sampleRate: number;
  /** Fades to a peak level in dB of full scale; `undefined` fades out. */
  tone(levelDb: number | undefined): void;
  /** Records the first input channel. `during` is called after `afterMs`. */
  record(ms: number, during?: { readonly afterMs: number; readonly run: () => void }): Promise<Float32Array>;
  close(): Promise<void>;
}

const FADE_S = 0.02;
const WORKLET = `registerProcessor("tap", class extends AudioWorkletProcessor {
  process([input]) { if (input[0]) this.port.postMessage(input[0].slice()); return true; }
});`;

export async function openLoopback(inputId: string, outputId: string, toneHz: number): Promise<Loopback> {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { deviceId: { exact: inputId }, echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: { ideal: 2 } },
  });
  const [track] = stream.getAudioTracks();
  if (track === undefined) throw new Error("the browser returned a stream without an audio track");
  const settings = track.getSettings();
  // Chrome's own extension of AudioContext, not in TypeScript's library yet
  const context = new AudioContext(settings.sampleRate === undefined ? {} : { sampleRate: settings.sampleRate }) as AudioContext & { setSinkId?(id: string): Promise<void> };
  const close = async (): Promise<void> => {
    track.stop();
    await context.close();
  };
  try {
    if (context.setSinkId === undefined) throw new Error("this browser cannot choose the audio output");
    await context.setSinkId(outputId);
    const module = URL.createObjectURL(new Blob([WORKLET], { type: "text/javascript" }));
    await context.audioWorklet.addModule(module).finally(() => URL.revokeObjectURL(module));
    await context.resume();
  } catch (error) {
    await close();
    throw error;
  }

  const oscillator = new OscillatorNode(context, { frequency: toneHz });
  const volume = new GainNode(context, { gain: 0 });
  // only the left output: the right one may be connected to something else
  const left = new ChannelMergerNode(context, { numberOfInputs: 2 });
  oscillator.connect(volume).connect(left, 0, 0);
  left.connect(context.destination);
  oscillator.start();

  const tap = new AudioWorkletNode(context, "tap", { numberOfOutputs: 0 });
  context.createMediaStreamSource(stream).connect(tap);
  let take: ((chunk: Float32Array) => void) | undefined;
  tap.port.onmessage = ({ data }: MessageEvent<Float32Array>) => take?.(data);

  return {
    settings,
    label: track.label,
    sampleRate: context.sampleRate,
    tone(levelDb) {
      volume.gain.cancelScheduledValues(context.currentTime);
      volume.gain.setTargetAtTime(levelDb === undefined ? 0 : 10 ** (levelDb / 20), context.currentTime, FADE_S);
    },
    record: (ms, during) =>
      new Promise((resolve, reject) => {
        const samples = new Float32Array(Math.round((ms * context.sampleRate) / 1000));
        const startAt = during === undefined ? Infinity : (during.afterMs * context.sampleRate) / 1000;
        let filled = 0;
        let started = false;
        const silence = setTimeout(() => {
          take = undefined;
          reject(new Error("the audio input stopped delivering"));
        }, ms + 3000);
        take = (chunk) => {
          samples.set(chunk.subarray(0, samples.length - filled), filled);
          filled = Math.min(samples.length, filled + chunk.length);
          if (!started && filled >= startAt) {
            started = true;
            during?.run();
          }
          if (filled < samples.length) return;
          take = undefined;
          clearTimeout(silence);
          resolve(samples);
        };
      }),
    close,
  };
}
