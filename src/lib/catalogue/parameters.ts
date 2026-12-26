/**
 * The canonical parameter catalogue: what a parameter is, in which unit, never how far
 * it goes. Ranges, steps and defaults are device facts and stand in the profile. An enum lists the
 * superset over all devices; a profile selects from it.
 */

export type Unit = "dB" | "Hz" | "ms" | "Q" | "%" | "ratio" | "index";

export type ParamDef =
  | { readonly kind: "numeric"; readonly unit: Unit; readonly meaning: string }
  | { readonly kind: "enum"; readonly values: readonly string[]; readonly meaning: string }
  | { readonly kind: "boolean"; readonly meaning: string }
  | { readonly kind: "text"; readonly meaning: string }
  /** Indices or per-source values — the matrix and the link groups. */
  | { readonly kind: "list"; readonly unit?: Unit; readonly meaning: string };

const numeric = (unit: Unit, meaning: string) => ({ kind: "numeric", unit, meaning }) as const;
const boolean = (meaning: string) => ({ kind: "boolean", meaning }) as const;
const text = (meaning: string) => ({ kind: "text", meaning }) as const;
const oneOf = <const V extends readonly string[]>(values: V, meaning: string) => ({ kind: "enum", values, meaning }) as const;

/** Filter characteristic and slope in dB per octave; `custom` filters expose their second-order cells. */
const SLOPES = [
  "bypass", "butterworth-6", "butterworth-12", "butterworth-18", "butterworth-24", "butterworth-30", "butterworth-36",
  "butterworth-42", "butterworth-48", "bessel-6", "bessel-12", "bessel-18", "bessel-24", "bessel-30", "bessel-36",
  "bessel-42", "bessel-48", "linkwitz-riley-12", "linkwitz-riley-24", "linkwitz-riley-36", "linkwitz-riley-48",
  "custom-12", "custom-18", "custom-24",
] as const;

export const PARAMETERS = {
  "channel.name": text("Name of the channel"),
  gain: numeric("dB", "Level change of the channel"),
  mute: boolean("The channel is silent"),
  polarity: oneOf(["normal", "inverted"], "Signal polarity, 0° or 180°"),
  "delay.time": numeric("ms", "Time the signal is held back"),

  "gate.bypass": boolean("The noise gate is out of the signal path"),
  "gate.threshold": numeric("dB", "Level below which the gate closes"),
  "gate.attack": numeric("ms", "Time the gate takes to open"),
  "gate.hold": numeric("ms", "Time the gate stays open after the level fell below the threshold"),
  "gate.release": numeric("ms", "Time the gate takes to close"),

  "agc.bypass": boolean("The automatic gain control is out of the signal path"),
  "agc.expansion.threshold": numeric("dB", "Level below which the signal is expanded"),
  "agc.expansion.ratio": numeric("ratio", "Expansion, x in 1:x"),
  "agc.expansion.time": numeric("ms", "Time constant of the expansion"),
  "agc.hold.threshold": numeric("dB", "Level below which the gain is held"),
  "agc.compression.threshold": numeric("dB", "Level above which the signal is compressed"),
  "agc.compression.ratio": numeric("ratio", "Compression, x in x:1"),
  "agc.compression.time": numeric("ms", "Time constant of the compression"),

  "eq.bypass": boolean("The equalizer is out of the signal path"),
  "eq.mode": oneOf(["graphic", "parametric"], "Which equalizer occupies the slot"),
  "geq.bypass": boolean("The graphic equalizer is out of the signal path"),
  "geq.band.gain": numeric("dB", "Boost or cut of a band with a fixed centre frequency"),
  "peq.band.bypass": boolean("The band is out of the signal path"),
  "peq.band.type": oneOf(
    ["peak", "low-shelf", "high-shelf", "low-pass", "low-pass-6", "low-pass-12", "high-pass", "high-pass-6", "high-pass-12",
      "all-pass", "all-pass-1", "all-pass-2"],
    "Shape of the band; a number is the slope in dB per octave, or the order of an all-pass",
  ),
  "peq.band.frequency": numeric("Hz", "Centre or corner frequency"),
  "peq.band.q": numeric("Q", "Quality of the band: higher is narrower"),
  "peq.band.gain": numeric("dB", "Boost or cut of the band"),

  "filter.slope": oneOf(SLOPES, "Characteristic and slope of the high-pass or low-pass, or bypass"),
  "filter.frequency": numeric("Hz", "Corner frequency; of a custom filter, that of its first cell"),
  "filter.cell.frequency": numeric("Hz", "Corner frequency of the custom filter's second cell"),
  "filter.cell.q": numeric("Q", "Quality of one cell of a custom filter"),

  "comp.threshold": numeric("dB", "Level above which the compressor acts"),
  "comp.ratio": numeric("ratio", "Compression, x in x:1"),
  "comp.knee.percent": numeric("%", "Softness of the knee, 0 % hard to 100 % soft"),
  "comp.knee.width": numeric("dB", "Width of the knee; 0 dB is hard"),
  "comp.attack": numeric("ms", "Time the compressor takes to act"),
  "comp.release": numeric("ms", "Time the compressor takes to let go"),
  "comp.makeup": numeric("dB", "Gain after the compressor"),
  "limiter.threshold": numeric("dB", "Level the limiter holds"),
  "limiter.attack": numeric("ms", "Time the limiter takes to act"),
  "limiter.release": numeric("ms", "Time the limiter takes to let go"),

  "insert.mode": oneOf(["feedback-eliminator", "sub-harmonics"], "Which process occupies the slot"),
  "feedback.active": boolean("The device searches for feedback and places notches by itself"),
  "feedback.fixedNotches": numeric("index", "How many notches the search may fix"),
  "feedback.type": oneOf(["speech", "low-music", "mid-music", "high-music"], "Sensitivity preset of the search"),
  "feedback.liveLift": boolean("Live notches are lifted again after a time"),
  "feedback.liftAfter": numeric("ms", "Time until a live notch is lifted"),
  "feedback.notch.frequency": numeric("Hz", "Where the device placed the notch last"),
  "feedback.notch.inserted": boolean("The notch is in the signal path"),
  "feedback.sensitivity.speech": numeric("index", "Sensitivity of the speech preset"),
  "feedback.sensitivity.lowMusic": numeric("index", "Sensitivity of the low music preset"),
  "feedback.sensitivity.midMusic": numeric("index", "Sensitivity of the mid music preset"),
  "feedback.sensitivity.highMusic": numeric("index", "Sensitivity of the high music preset"),
  "subharmonics.bypass": boolean("The sub-harmonic synthesizer is out of the signal path"),
  "subharmonics.mix": numeric("%", "Share of the synthesized signal"),
  "subharmonics.range": oneOf(["24-36", "36-56"], "Frequency range of the synthesized signal in Hz"),

  "matrix.sources": { kind: "list", meaning: "Which sources feed the destination, as indices into the matrix's sources" },
  "matrix.levels": { kind: "list", unit: "dB", meaning: "Level of each source at this destination" },
  "link.members": { kind: "list", meaning: "Strips this strip leads, itself included; empty when another strip leads it" },

  "input.source": oneOf(["analog", "digital", "pink-noise", "white-noise", "tone"], "What feeds the inputs"),
  "input.mode": oneOf(["dual-mono", "stereo"], "Whether the inputs are set separately or as one pair"),
  "generator.frequency": numeric("Hz", "Frequency of the internal test tone"),
  "generator.level": numeric("dB", "Level of the internal test tone"),
  "display.delayUnit": oneOf(["ms", "m", "ft"], "Unit in which delays are shown; the delay itself does not change"),
} as const satisfies Record<string, ParamDef>;

export type ParamId = keyof typeof PARAMETERS;
