/** PHONIC i2600 — 2 in, 6 out. Evidence: manual.md, protocol/parameters.md. */

import { SCALES as S } from "../protocol/phonic-i2600/index.ts";
import type { AnyDriver } from "../protocol/driver.ts";
import type { Constraint } from "../catalogue/index.ts";
import { alternative, block, items, sourced, type BlockInstance, type DeviceProfile, type Slot, type Strip } from "./types.ts";

const FLAG: Constraint = { kind: "boolean" };
const parameters = (section: string) => `protocol/parameters.md, ${section}`;
const verified = (section: string) => sourced("verified", parameters(section));
const dBu = <C extends Constraint>(constraint: C): C => ({ ...constraint, reference: "dBu" });

const REFERENCE_STATE = sourced("verified", "reference state, captures/2026-10-02_14");
/** Every band flat at 1 kHz; the inputs' first and last band are shelves. */
const basicEq = (types: readonly string[]) => ({
  values: types.map((type) => ({ type, frequency: 1000, q: 1, gain: 0, bypassed: false })),
  evidence: REFERENCE_STATE,
});
const NOTCHES = 7;
const GEQ_CENTRES = [25, 40, 63, 100, 160, 250, 400, 630, 1000, 1600, 2500, 4000, 6300, 10000, 16000] as const;

const gain = block({ id: "gain", type: "gain", fields: { gain: S.gain.constraint }, evidence: verified("Gain — inputs and outputs") });
const mute = block({ id: "mute", type: "mute", fields: { muted: FLAG }, evidence: verified("Mute") });
const delay = block({ id: "delay", type: "delay", fields: { time: S.delay.constraint }, evidence: verified("Delay") });

const eq = alternative({
  block: block({
    id: "eq", type: "eqSelect", label: "Sel EQ", fields: { mode: S.eqMode.constraint, bypassed: FLAG },
    bypass: { field: "bypassed", value: true }, evidence: verified("Sel EQ"),
  }),
  selector: "mode",
  members: [
    {
      covers: ["graphic"],
      blocks: [block({
        id: "geq", type: "geq", label: "GEQ 15 Bands", fields: {}, evidence: verified("GEQ band value"),
        items: items({ type: "geqBand", count: GEQ_CENTRES.length, centres: GEQ_CENTRES, fields: { gain: S.eqGain.constraint }, evidence: verified("GEQ band value") }),
      })],
    },
    {
      covers: ["parametric"],
      blocks: [block({
        id: "peq", type: "peq", label: "PEQ 7 Bands", fields: {}, evidence: verified("PEQ band"),
        items: items({
          type: "peqBand", count: 7, evidence: verified("PEQ band"),
          basic: basicEq(["high-shelf", "peak", "peak", "peak", "peak", "peak", "low-shelf"]),
          fields: { type: S.inputPeqType.constraint, frequency: S.peqFrequency.constraint, q: S.peqQ.constraint, gain: S.eqGain.constraint, bypassed: FLAG },
        }),
      })],
    },
  ],
});

const insert = alternative({
  block: block({ id: "insert", type: "insertSelect", label: "Select App", fields: { mode: S.insertMode.constraint }, evidence: verified("Feedback eliminator and sub-harmonics") }),
  selector: "mode",
  members: [
    {
      covers: ["feedback-eliminator"],
      blocks: [block({
        id: "feedback", type: "feedbackEliminator", label: "Feedback Eliminator",
        fields: {
          active: FLAG, fixedNotches: S.fixedNotches.constraint, type: S.feedbackType.constraint, liveLift: FLAG, liftAfter: S.liftAfter.constraint,
        },
        items: items({
          type: "feedbackNotch", count: NOTCHES, fields: { frequency: S.peqFrequency.constraint, inserted: FLAG },
          evidence: verified("The notch slots and the active-notch mask"),
        }),
        evidence: verified("Feedback eliminator and sub-harmonics"),
      })],
    },
    {
      covers: ["sub-harmonics"],
      blocks: [block({
        id: "subHarmonics", type: "subHarmonics", label: "Sub Harmonics",
        fields: { bypassed: FLAG, mix: S.subHarmonicsMix.constraint, range: S.subHarmonicsRange.constraint },
        bypass: { field: "bypassed", value: true }, evidence: verified("Feedback eliminator and sub-harmonics"),
      })],
    },
  ],
});

const inputStrip = (name: string): Strip => ({
  name,
  chain: [
    block({
      id: "gate", type: "noiseGate", label: "Noise Gate",
      fields: { bypassed: FLAG, threshold: dBu(S.gateThreshold.constraint), attack: S.gateAttack.constraint, release: S.gateRelease.constraint },
      bypass: { field: "bypassed", value: true }, evidence: verified("Noise gate"),
      basic: { values: { threshold: -80, attack: 1, release: 10 }, evidence: REFERENCE_STATE },
    }),
    gain,
    block({
      id: "agc", type: "agc", label: "AGC", bypass: { field: "bypassed", value: true }, toolRules: ["agcThresholdOrder"],
      fields: {
        bypassed: FLAG, expThreshold: dBu(S.agcExpThreshold.constraint), expRatio: S.agcExpRatio.constraint, expTime: S.agcExpTime.constraint,
        holdThreshold: dBu(S.agcHoldThreshold.constraint), cmpThreshold: dBu(S.agcCmpThreshold.constraint), cmpRatio: S.agcCmpRatio.constraint,
        cmpTime: S.agcCmpTime.constraint,
      },
      evidence: verified("AGC"),
      basic: {
        values: { expThreshold: -54, expRatio: 1, expTime: 57, holdThreshold: -29, cmpThreshold: 6, cmpRatio: 16, cmpTime: 14 }, evidence: REFERENCE_STATE,
      },
    }),
    delay,
    eq,
    insert,
    mute,
  ],
  order: { claim: "documented", evidence: sourced("manual", "manual.md, Anhang B: block diagram; gain and mute are not drawn (A35)") },
});

/** Q only where the filter has it: `Custom -12` in the first cell, `-18` in the second, `-24` in both. */
function filter(id: string, label: string): Slot {
  const cell = (n: 0 | 1): BlockInstance => block({
    id: `${id}.${n}`, type: "filterCell", evidence: verified("Crossover"),
    fields: n === 0 ? { q: S.crossoverQ.constraint } : { frequency: S.crossoverFrequency.constraint, q: S.crossoverQ.constraint },
  });
  const custom = ["custom-12", "custom-18", "custom-24"];
  return alternative({
    block: block({
      id, label, type: "filter", fields: { slope: S.slope.constraint, frequency: S.crossoverFrequency.constraint },
      bypass: { field: "slope", value: "bypass" }, evidence: verified("Crossover"),
    }),
    selector: "slope",
    members: [
      { covers: (S.slope.constraint.kind === "enum" ? S.slope.constraint.values : []).filter((slope) => !custom.includes(slope)), blocks: [] },
      { covers: ["custom-12"], blocks: [cell(0)] },
      { covers: ["custom-18"], blocks: [cell(1)] },
      { covers: ["custom-24"], blocks: [cell(0), cell(1)] },
    ],
  });
}

const outputStrip = (n: number): Strip => ({
  name: `Out ${n + 1}`,
  chain: [
    block({
      id: "name", type: "name", label: "Name", fields: { name: S.outputName.constraint }, evidence: verified("Output channel name"),
    }),
    gain,
    filter("highPass", "HPF"),
    filter("lowPass", "LPF"),
    block({
      id: "peq", type: "peq", label: "EQ", fields: { bypassed: FLAG }, bypass: { field: "bypassed", value: true }, evidence: verified("EQ Byp"),
      items: items({
        type: "peqBand", count: 4, evidence: verified("PEQ band"), basic: basicEq(["peak", "peak", "peak", "peak"]),
        fields: { type: S.outputPeqType.constraint, frequency: S.peqFrequency.constraint, q: S.peqQ.constraint, gain: S.eqGain.constraint, bypassed: FLAG },
      }),
    }),
    delay,
    block({
      id: "compressor", type: "compressor", label: "RMS Compressor",
      fields: {
        threshold: dBu(S.compThreshold.constraint), ratio: { ...S.compRatio.constraint, sentinels: [{ value: 1, meaning: "off" }] } as Constraint,
        kneePercent: S.compKnee.constraint, attack: S.compAttack.constraint, release: S.compRelease.constraint, makeup: S.compMakeup.constraint,
      },
      evidence: verified("Compressor"),
      basic: { values: { threshold: 16, ratio: 1, kneePercent: 0, attack: 50, release: 500, makeup: 0 }, evidence: REFERENCE_STATE },
    }),
    block({
      id: "limiter", type: "limiter", label: "Peak Limiter",
      // the tool titles the block "Peak Limiter OFF" at +16 dBu and only there (captures/2026-12-26_19, _23, _46)
      fields: { threshold: { ...dBu(S.limiterThreshold.constraint), sentinels: [{ value: 16, meaning: "off" }] } as Constraint, attack: S.limiterAttack.constraint, release: S.limiterRelease.constraint },
      evidence: verified("Limiter"),
      basic: { values: { threshold: 16, attack: 20, release: 100 }, evidence: REFERENCE_STATE },
    }),
    block({ id: "polarity", type: "polarity", fields: { polarity: { kind: "enum", values: ["normal", "inverted"] } }, evidence: verified("Polarity") }),
    mute,
  ],
  order: { claim: "documented", evidence: sourced("manual", "manual.md, Anhang B: block diagram; gain, polarity and mute are not drawn (A35)") },
});

export const profile: DeviceProfile = {
  identity: { manufacturer: "PHONIC", model: "i2600", testedVersions: ["V1.07"] },
  topology: {
    inputs: [inputStrip("In A"), inputStrip("In B")],
    routing: {
      sources: [{ kind: "strip", input: 0 }, { kind: "strip", input: 1 }, { kind: "sum", of: [0, 1] }],
      fields: { sources: S.matrixSource.constraint },
      evidence: verified("Output record: +0x00 is the routing matrix"),
    },
    outputs: Array.from({ length: 6 }, (_, n) => outputStrip(n)),
    system: [
      block({ id: "source", type: "inputSource", label: "Source", fields: { source: S.inputSource.constraint }, evidence: verified("Input source") }),
      block({ id: "generator", type: "generator", label: "Tone Generator", fields: { frequency: S.toneFrequency.constraint, level: S.toneLevel.constraint }, evidence: verified("Tone generator") }),
      block({ id: "inputMode", type: "inputMode", label: "Input Mode Setup", fields: { mode: S.inputMode.constraint }, evidence: verified("Input mode") }),
      block({
        id: "sensitivity", type: "feedbackSensitivity", label: "Sensitivity Type",
        fields: { speech: S.sensitivity.constraint, lowMusic: S.sensitivity.constraint, midMusic: S.sensitivity.constraint, highMusic: S.sensitivity.constraint },
        evidence: verified("The sensitivity is off by one"),
      }),
    ],
  },
  links: [{
    side: "input", membership: { kind: "modeSelected", path: "system.inputMode", field: "mode", value: "stereo" }, independent: [],
    evidence: sourced("probable", `${parameters("Switching to Stereo destroys input B's settings")}: twelve points verified, not the whole strip`),
  }],
  driver: () => import("../protocol/phonic-i2600/driver.ts").then((module): AnyDriver => module.i2600Driver),
  transports: [{ kind: "serial", baudRate: 9600, dataBits: 8, stopBits: 1, parity: "none", usb: { vendorId: 0x1a86, productId: 0x7523 } }],
  timing: { answerTimeoutMs: 2000 },
  unlock: { length: 6, charset: "digits", factoryPassword: "000000", checkedBy: "software", evidence: verified("Password and system lock") },
  afterLostLink: { kind: "panel-locked", evidence: sourced("probable", "reverse-engineering.md: a key at the panel releases it (operator, 2026-10-02_11)") },
  presets: {
    slots: Array.from({ length: 50 }, (_, n) => ({ label: String(n + 1), kind: "user" })),
    name: { maxLength: 16, charset: "ascii" },
    operations: { recall: sourced("verified", "protocol/frames.md, Presets — store and recall"), store: sourced("verified", "protocol/frames.md, Presets — store and recall") },
    outside: ["system.sensitivity"],
  },
  operations: {
    clearNotches: verified("The notch slots and the active-notch mask"),
    lockPanel: verified("LOCK"), lockUnit: verified("Password and system lock"), unlockUnit: verified("Password and system lock"),
  },
  meters: {
    // 20·log10 of an amplitude count, no device reference: a display range, not a measured one (−6 dBFS on the rig reads about 69)
    scale: { min: 20, max: 80 }, reference: "none", intervalMs: 80, limiting: "compressor-or-limiter", clipping: true,
    channels: Array.from({ length: 8 }, () => verified("Metering")),
  },
  capabilities: {
    rta: { present: true, app: "not-reverse-engineered", evidence: sourced("manual", "manual.md, RTA Feature; the tool never opened its window (protocol/open.md)") },
    outputNames: { present: true, app: "deliberately-unimplemented", evidence: verified("Output channel name") },
    password: { present: true, app: "supported", evidence: verified("Password and system lock") },
    panelLock: { present: true, app: "supported", evidence: verified("LOCK") },
  },
  contested: {
    "in.*.gain": [{ value: "position between noise gate and AGC", source: "manual.md, A35: menu tree only, not in the block diagram" }],
    "in.*.gain.gain": [{ value: { min: -15, max: 15 }, source: "[Manual p. 5] (A1)" }],
    "in.*.peq.*.gain": [{ value: { min: -15, max: 15 }, source: "[Manual p. 16], shelving types (A4)" }],
    "out.*.gain.gain": [{ value: { min: -15, max: 15 }, source: "[Manual p. 8] (A1)" }],
    "out.*.peq": [{ value: "5 bands", source: "[Manual p. 11-12] (A8)" }],
    "out.*.peq.*.type": [{ value: "17 types", source: "[Manual p. 11] (A9)" }],
    "out.*.highPass.1.q": [{ value: "custom-18 has its Q in the first cell", source: "[Manual p. 10-11] (A12)" }],
    "out.*.lowPass.1.q": [{ value: "custom-18 has its Q in the first cell", source: "[Manual p. 10-11] (A12)" }],
    "out.*.compressor.threshold": [{ value: { min: -10, max: 20 }, source: "[Manual p. 8, 18] (A39)" }],
    "out.*.compressor.makeup": [{ value: "absent", source: "[Manual p. 8]: not in the menu tree; named without a range [Manual p. 23] (A28)" }],
    "out.*.limiter.attack": [{ value: { min: 5, max: 200 }, source: "[Manual p. 9, 18] (A40)" }],
    "out.*.limiter.release": [{ value: { min: 100, max: 3000 }, source: "[Manual p. 9, 18] (A41)" }],
    "out.*.limiter.threshold": [{ value: { min: -10, max: 20 }, source: "[Manual p. 9, 18], +20 = OFF (A42)" }],
    presets: [{ value: "some slots are factory presets", source: "[Manual p. 24] (A37)" }],
    "system.source.source": [{ value: ["analog", "digital", "pink-noise"], source: "[Manual p. 4, 12], front panel (A36)" }],
  },
};
