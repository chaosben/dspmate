/** Where audio samples come from: an audio interface, or a simulated room. */

export interface SampleSource {
  readonly label: string;
  readonly channelCount: number;
  readonly sampleRate: number;
  /** The newest `length` samples of a channel, at most `LONGEST`; valid until the next call for that channel. */
  newest(channel: number, length: number): Float32Array;
  /** Seconds of audio delivered so far: it stands still when the source does. */
  readonly time: number;
  onEnded(listener: () => void): void;
  close(): Promise<void>;
}

export const LONGEST = 32768;
/** The power of two closest to a duration, so that windows last as long at every sample rate. */
export const windowLength = (seconds: number, sampleRate: number): number => Math.min(LONGEST, 2 ** Math.round(Math.log2(seconds * sampleRate)));
