/**
 * Guides over a frequency response: what to do in which range, in everyday words.
 *
 * A new subject needs an entry in `GUIDES` and its texts in `messages.ts`, nothing else. Its zones rise in
 * frequency and do not overlap; gaps are fine where there is nothing to say.
 */

import type { MessageKey } from "./messages.ts";

/** What to do with a range. It means the same, and looks the same, in every guide. */
export type Advice = "boost" | "cut" | "keep" | "remove";

export interface GuideZone {
  readonly from: number;
  readonly to: number;
  readonly advice: Advice;
  /** Why, and what to listen for. */
  readonly text: MessageKey;
}
export interface FrequencyGuide {
  /** Remembered in the browser, so it never changes. */
  readonly id: string;
  readonly name: MessageKey;
  readonly zones: readonly GuideZone[];
}

/**
 * After "Facts about speech intelligibility", DPA Microphones, with its two charts read by eye:
 * https://www.dpamicrophones.com/mic-university/background-knowledge/facts-about-speech-intelligibility/
 *
 * - High-pass at 125 Hz: 100 % understood, at 500 Hz: 95 %. Men's voices begin at 100 to 120 Hz, hence the more careful 100.
 * - Low-pass at 8 kHz: some 95 %, at 4 kHz: some 91 %, at 1 kHz: below 40 %.
 * - Share of the octaves around 125 Hz … 8 kHz: 2, 4, 13, 20, 32, 25, 5 %.
 *
 * What the texts say about rumble, boom, hiss and feedback is common practice, not from there.
 */
const SPEECH: FrequencyGuide = {
  id: "speech",
  name: "guide.speech",
  zones: [
    { from: 20, to: 100, advice: "remove", text: "guide.speech.rumble" },
    { from: 100, to: 500, advice: "cut", text: "guide.speech.warmth" },
    { from: 500, to: 1000, advice: "keep", text: "guide.speech.voice" },
    { from: 1000, to: 4000, advice: "boost", text: "guide.speech.clarity" },
    { from: 4000, to: 8000, advice: "keep", text: "guide.speech.hiss" },
    { from: 8000, to: 20000, advice: "remove", text: "guide.speech.brilliance" },
  ],
};

export const GUIDES: readonly FrequencyGuide[] = [SPEECH];

/** `100–500 Hz`, `1–4 kHz`, `500 Hz – 1 kHz`. */
export function rangeText({ from, to }: GuideZone, number: (value: number, digits: number) => string): string {
  const inKilo = (hz: number): boolean => hz >= 1000;
  const value = (hz: number): string => (inKilo(hz) ? number(hz / 1000, hz % 1000 === 0 ? 0 : 1) : number(hz, 0));
  const unit = (hz: number): string => (inKilo(hz) ? "kHz" : "Hz");
  return unit(from) === unit(to) ? `${value(from)}–${value(to)} ${unit(to)}` : `${value(from)} ${unit(from)} – ${value(to)} ${unit(to)}`;
}
