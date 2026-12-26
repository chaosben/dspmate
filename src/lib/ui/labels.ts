/** Names of parameters, blocks and options, German and English. The records are complete or do not compile. */

import type { BlockTypeId, ParamId } from "../catalogue/index.ts";
import type { Language } from "./messages.ts";

type Label = readonly [de: string, en: string];
const inLanguage = (label: Label, language: Language): string => label[language === "de" ? 0 : 1];

const PARAMETER_LABELS: Readonly<Record<ParamId, Label>> = {
  "channel.name": ["Name", "Name"],
  gain: ["Gain", "Gain"],
  mute: ["Stumm", "Mute"],
  polarity: ["Polarität", "Polarity"],
  "delay.time": ["Delay", "Delay"],
  "gate.bypass": ["Umgangen", "Bypassed"],
  "gate.threshold": ["Threshold", "Threshold"],
  "gate.attack": ["Attack", "Attack"],
  "gate.hold": ["Hold", "Hold"],
  "gate.release": ["Release", "Release"],
  "agc.bypass": ["Umgangen", "Bypassed"],
  "agc.expansion.threshold": ["Expansion: Threshold", "Expansion threshold"],
  "agc.expansion.ratio": ["Expansion: Ratio", "Expansion ratio"],
  "agc.expansion.time": ["Expansion: Zeit", "Expansion time"],
  "agc.hold.threshold": ["Hold: Threshold", "Hold threshold"],
  "agc.compression.threshold": ["Kompression: Threshold", "Compression threshold"],
  "agc.compression.ratio": ["Kompression: Ratio", "Compression ratio"],
  "agc.compression.time": ["Kompression: Zeit", "Compression time"],
  "eq.bypass": ["Umgangen", "Bypassed"],
  "eq.mode": ["Art", "Kind"],
  "geq.bypass": ["Umgangen", "Bypassed"],
  "geq.band.gain": ["Gain", "Gain"],
  "peq.band.bypass": ["Umgangen", "Bypassed"],
  "peq.band.type": ["Form", "Shape"],
  "peq.band.frequency": ["Frequenz", "Frequency"],
  "peq.band.q": ["Q", "Q"],
  "peq.band.gain": ["Gain", "Gain"],
  "filter.slope": ["Filter", "Filter"],
  "filter.frequency": ["Frequenz", "Frequency"],
  "filter.cell.frequency": ["Frequenz", "Frequency"],
  "filter.cell.q": ["Q", "Q"],
  "comp.threshold": ["Threshold", "Threshold"],
  "comp.ratio": ["Ratio", "Ratio"],
  "comp.knee.percent": ["Knee", "Knee"],
  "comp.knee.width": ["Knee", "Knee"],
  "comp.attack": ["Attack", "Attack"],
  "comp.release": ["Release", "Release"],
  "comp.makeup": ["Makeup-Gain", "Makeup gain"],
  "limiter.threshold": ["Threshold", "Threshold"],
  "limiter.attack": ["Attack", "Attack"],
  "limiter.release": ["Release", "Release"],
  "insert.mode": ["Funktion", "Function"],
  "feedback.active": ["Aktiv", "Active"],
  "feedback.fixedNotches": ["Feste Notches", "Fixed notches"],
  "feedback.type": ["Material", "Material"],
  "feedback.liveLift": ["Live-Notches wieder lösen", "Lift live notches"],
  "feedback.liftAfter": ["Lösen nach", "Lift after"],
  "feedback.notch.frequency": ["Frequenz", "Frequency"],
  "feedback.notch.inserted": ["Aktiv", "Active"],
  "feedback.sensitivity.speech": ["Sprache", "Speech"],
  "feedback.sensitivity.lowMusic": ["Musik, leise", "Low music"],
  "feedback.sensitivity.midMusic": ["Musik, mittel", "Mid music"],
  "feedback.sensitivity.highMusic": ["Musik, laut", "High music"],
  "subharmonics.bypass": ["Umgangen", "Bypassed"],
  "subharmonics.mix": ["Anteil", "Mix"],
  "subharmonics.range": ["Bereich", "Range"],
  "matrix.sources": ["Quellen", "Sources"],
  "matrix.levels": ["Pegel je Quelle", "Level per source"],
  "link.members": ["Gekoppelt", "Coupled"],
  "input.source": ["Quelle", "Source"],
  "input.mode": ["Betriebsart", "Mode"],
  "generator.frequency": ["Frequenz", "Frequency"],
  "generator.level": ["Pegel", "Level"],
  "display.delayUnit": ["Einheit im Gerätedisplay", "Unit on the unit's display"],
};
export const parameterLabel = (id: ParamId, language: Language): string => inLanguage(PARAMETER_LABELS[id], language);

export type LabelledBlock = BlockTypeId | "highPass" | "lowPass";
const BLOCK_LABELS: Readonly<Record<LabelledBlock, Label>> = {
  name: ["Name", "Name"],
  gain: ["Gain", "Gain"],
  mute: ["Stumm", "Mute"],
  polarity: ["Polarität", "Polarity"],
  delay: ["Delay", "Delay"],
  noiseGate: ["Gate", "Gate"],
  agc: ["AGC", "AGC"],
  eqSelect: ["EQ", "EQ"],
  geq: ["Grafischer EQ", "Graphic EQ"],
  geqBand: ["Band", "Band"],
  peq: ["Parametrischer EQ", "Parametric EQ"],
  peqBand: ["Band", "Band"],
  filter: ["Filter", "Filter"],
  highPass: ["High Pass", "High-pass"],
  lowPass: ["Low Pass", "Low-pass"],
  filterCell: ["Filterzelle", "Filter cell"],
  compressor: ["Kompressor", "Compressor"],
  limiter: ["Limiter", "Limiter"],
  insertSelect: ["Feedback / Subbass", "Feedback / sub-bass"],
  feedbackEliminator: ["Feedback-Unterdrückung", "Feedback eliminator"],
  feedbackNotch: ["Notch", "Notch"],
  feedbackSensitivity: ["Empfindlichkeit der Feedback-Unterdrückung", "Sensitivity of the feedback eliminator"],
  subHarmonics: ["Subharmonische", "Sub-harmonics"],
  matrixRow: ["Routing", "Routing"],
  link: ["Kopplung", "Coupling"],
  inputSource: ["Eingangsquelle", "Input source"],
  inputMode: ["Eingänge", "Inputs"],
  generator: ["Testton", "Test tone"],
  display: ["Anzeige am Gerät", "The unit's display"],
};
export const blockLabel = (type: LabelledBlock, language: Language): string => inLanguage(BLOCK_LABELS[type], language);

const VALUE_LABELS: Readonly<Record<string, Label>> = {
  normal: ["Normal", "Normal"],
  inverted: ["Gedreht (180°)", "Inverted (180°)"],
  graphic: ["Grafisch", "Graphic"],
  parametric: ["Parametrisch", "Parametric"],
  bypass: ["Aus", "Off"],
  peak: ["Peak", "Peak"],
  "low-shelf": ["Low Shelf", "Low shelf"],
  "high-shelf": ["High Shelf", "High shelf"],
  "low-pass": ["Low Pass", "Low-pass"],
  "high-pass": ["High Pass", "High-pass"],
  "all-pass": ["All Pass", "All-pass"],
  "low-pass-6": ["Low Pass 6 dB", "Low-pass 6 dB"],
  "low-pass-12": ["Low Pass 12 dB", "Low-pass 12 dB"],
  "high-pass-6": ["High Pass 6 dB", "High-pass 6 dB"],
  "high-pass-12": ["High Pass 12 dB", "High-pass 12 dB"],
  "all-pass-1": ["All Pass 1. Ordnung", "All-pass 1st order"],
  "all-pass-2": ["All Pass 2. Ordnung", "All-pass 2nd order"],
  "feedback-eliminator": ["Feedback-Unterdrückung", "Feedback eliminator"],
  "sub-harmonics": ["Subharmonische", "Sub-harmonics"],
  speech: ["Sprache", "Speech"],
  "low-music": ["Musik, leise", "Low music"],
  "mid-music": ["Musik, mittel", "Mid music"],
  "high-music": ["Musik, laut", "High music"],
  "24-36": ["24–36 Hz", "24–36 Hz"],
  "36-56": ["36–56 Hz", "36–56 Hz"],
  analog: ["Analog", "Analogue"],
  digital: ["Digital", "Digital"],
  "pink-noise": ["Rosa Rauschen", "Pink noise"],
  "white-noise": ["Weißes Rauschen", "White noise"],
  tone: ["Testton", "Test tone"],
  "dual-mono": ["Getrennt (Dual Mono)", "Separate (dual mono)"],
  stereo: ["Stereo", "Stereo"],
  ms: ["Millisekunden", "Milliseconds"],
  m: ["Meter", "Metres"],
  ft: ["Fuß", "Feet"],
};
const FAMILIES: Readonly<Record<string, Label>> = {
  butterworth: ["Butterworth", "Butterworth"], bessel: ["Bessel", "Bessel"], "linkwitz-riley": ["Linkwitz-Riley", "Linkwitz-Riley"], custom: ["Frei", "Custom"],
};
/** An option of an enumeration; filter slopes are put together from family and steepness. */
export function valueLabel(value: string, language: Language): string {
  const label = VALUE_LABELS[value];
  if (label !== undefined) return inLanguage(label, language);
  const [, family = "", steepness = ""] = /^(.+)-(\d+)$/.exec(value) ?? [];
  const known = FAMILIES[family];
  return known === undefined ? value : `${inLanguage(known, language)} ${steepness} ${language === "de" ? "dB/Okt." : "dB/oct"}`;
}

const CAPABILITY_LABELS: Readonly<Record<string, Label>> = {
  rta: ["Echtzeit-Analysator (RTA)", "Real-time analyser (RTA)"],
  outputNames: ["Ausgänge umbenennen", "Renaming outputs"],
  password: ["Passwort ändern", "Changing the password"],
  panelLock: ["Bedienfeld sperren", "Locking the panel"],
  unitLock: ["Mit Passwort entsperren", "Unlocking with a password"],
  setPassword: ["Passwort ändern", "Changing the password"],
  pts: ["Einschaltsperre (PTS)", "Power-on lock (PTS)"],
  slotFiles: ["Dateien des Herstellerprogramms", "Files of the manufacturer's software"],
  deviceId: ["Geräte-ID und Netzwerk", "Device ID and network"],
  serialRemote: ["Steuerung über RS-232", "Control over RS-232"],
};
export const capabilityLabel = (id: string, language: Language): string => inLanguage(CAPABILITY_LABELS[id] ?? [id, id], language);
export const LABELLED_CAPABILITIES: ReadonlySet<string> = new Set(Object.keys(CAPABILITY_LABELS));
