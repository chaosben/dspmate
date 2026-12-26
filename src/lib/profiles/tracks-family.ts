/**
 * The t.racks DSP 204 / 206 / 408 family: one manual, one tool, different channel counts. Whatever a sibling could do differently is a required argument; the matrix follows from the
 * channels.
 */

import type { Constraint } from "../catalogue/index.ts";
import type { AnyDriver, OperationKind } from "../protocol/driver.ts";
import { SCALES as S } from "../protocol/tracks-dsp206/index.ts";
import { block, items, sourced, type Basic, type Contested, type DeviceProfile, type Reading, type Slot, type Sourced, type Strip } from "./types.ts";

const FLAG: Constraint = { kind: "boolean" };
const verified = (section: string) => sourced("verified", `protocol/parameters.md, ${section}`);

const GEQ_CENTRES = [
  20, 25, 31.5, 40, 50, 63, 80, 100, 125, 160, 200, 250, 315, 400, 500, 630, 800, 1000, 1250, 1600, 2000, 2500, 3150, 4000, 5000, 6300,
  8000, 10000, 12500, 16000, 20000,
];

export interface FamilyMember {
  readonly model: string;
  readonly selfReport: { readonly prefix: string; readonly tested: readonly string[] };
  readonly testedVersions: readonly string[];
  readonly inputs: readonly string[];
  readonly outputs: readonly string[];
  readonly peqBands: { readonly input: Contested<number>; readonly output: Contested<number> };
  /** Centre frequencies of the factory preset's flat EQ, one per band; all bands peak, Q 3. */
  readonly basicEq: { readonly input: readonly number[]; readonly output: readonly number[]; readonly evidence: Sourced };
  /** The factory preset's dynamics, the same on every channel. */
  readonly basicDynamics: {
    readonly gate: Basic<"noiseGate">["values"];
    readonly compressor: Basic<"compressor">["values"];
    readonly limiter: Basic<"limiter">["values"];
    readonly evidence: Sourced;
  };
  /** Which side has the block: the manual names both for each of these. */
  readonly gateOn: Contested<"input">;
  readonly limiterOn: Contested<"output">;
  readonly compressorOn: Contested<"output">;
  readonly driver: () => Promise<AnyDriver>;
  readonly usb: { readonly vendorId: number; readonly productId: number; readonly hasSerialNumber: boolean };
  readonly operations: { readonly [K in Exclude<OperationKind, "recall" | "store">]?: Sourced };
}

const evidenceOf = ({ level, source }: Sourced): Sourced => ({ level, source });

/** What both sides have, in the order the block diagram gives. */
function sharedBlocks(bands: Contested<number>, frequencies: readonly number[], basicEvidence: Sourced) {
  const filter = (id: string, label: string): Slot => block({
    id, label, type: "filter", fields: { slope: S.slope.constraint, frequency: S.frequency.constraint },
    bypass: { field: "slope", value: "bypass" }, evidence: verified("High-pass and low-pass"),
  });
  return {
    name: block({ id: "name", type: "name", fields: { name: S.name.constraint }, evidence: verified("Channel names") }),
    gain: block({ id: "gain", type: "gain", fields: { gain: S.gain.constraint }, evidence: verified("Gain") }),
    mute: block({ id: "mute", type: "mute", fields: { muted: FLAG }, evidence: verified("Mute") }),
    filters: [filter("highPass", "HighPass"), filter("lowPass", "LowPass")],
    peq: block({
      id: "peq", type: "peq", fields: { bypassed: FLAG }, bypass: { field: "bypassed", value: true }, evidence: verified("PEQ"),
      items: items({
        type: "peqBand", count: bands.value, evidence: evidenceOf(bands),
        basic: { values: frequencies.map((frequency) => ({ type: "peak", frequency, q: 3, gain: 0, bypassed: false })), evidence: basicEvidence },
        fields: { type: S.peqType.constraint, frequency: S.frequency.constraint, q: S.peqQ.constraint, gain: S.eqGain.constraint, bypassed: FLAG },
      }),
    }),
    polarity: block({ id: "polarity", type: "polarity", fields: { polarity: { kind: "enum", values: ["normal", "inverted"] } }, evidence: verified("Polarity") }),
    delay: block({ id: "delay", type: "delay", fields: { time: S.delay.constraint }, evidence: verified("Delay") }),
  };
}

export function tracksFamily(member: FamilyMember): DeviceProfile {
  const order = { claim: "documented", evidence: sourced("manual", "[Manual p. 28], block diagram drawn for the DSP 408") } as const;
  const link = (count: number) => block({
    id: "link", type: "link", label: "LINK", fields: { members: { kind: "indices", count, exclusivity: "free" } }, evidence: verified("Link and channel copy"),
  });
  const inputStrip = (name: string): Strip => {
    const shared = sharedBlocks(member.peqBands.input, member.basicEq.input, member.basicEq.evidence);
    return {
      name,
      chain: [
        shared.name, shared.gain,
        block({
          id: "gate", type: "noiseGate", label: "Gate", evidence: evidenceOf(member.gateOn),
          fields: { threshold: S.gateThreshold.constraint, attack: S.attack.constraint, hold: S.hold.constraint, release: S.release.constraint },
          basic: { values: member.basicDynamics.gate, evidence: member.basicDynamics.evidence },
        }),
        shared.mute, ...shared.filters,
        block({
          id: "geq", type: "geq", label: "GEQ", fields: { bypassed: FLAG }, bypass: { field: "bypassed", value: true }, evidence: verified("GEQ"),
          items: items({ type: "geqBand", count: GEQ_CENTRES.length, centres: GEQ_CENTRES, fields: { gain: S.eqGain.constraint }, evidence: verified("GEQ") }),
        }),
        shared.peq, shared.polarity, shared.delay, link(member.inputs.length),
      ],
      order,
    };
  };
  const outputStrip = (name: string): Strip => {
    const shared = sharedBlocks(member.peqBands.output, member.basicEq.output, member.basicEq.evidence);
    return {
      name,
      chain: [
        shared.name, ...shared.filters, shared.peq, shared.gain, shared.mute,
        block({
          id: "compressor", type: "compressor", label: "Comp", evidence: evidenceOf(member.compressorOn),
          basic: { values: member.basicDynamics.compressor, evidence: member.basicDynamics.evidence },
          fields: {
            threshold: S.dynamicsThreshold.constraint, kneeWidth: S.knee.constraint, attack: S.attack.constraint, release: S.release.constraint,
            ratio: { ...S.ratio.constraint, sentinels: [{ value: 1, meaning: "off" }, { value: Number.POSITIVE_INFINITY, meaning: "infinite" }] } as Constraint,
          },
        }),
        block({
          id: "limiter", type: "limiter", label: "Limit", evidence: evidenceOf(member.limiterOn),
          basic: { values: member.basicDynamics.limiter, evidence: member.basicDynamics.evidence },
          fields: { threshold: { ...S.dynamicsThreshold.constraint, sentinels: [{ value: 20, meaning: "off" }] } as Constraint, attack: S.attack.constraint, release: S.release.constraint },
          overrides: { threshold: sourced("probable", "protocol/parameters.md, Limiter: +20.0 dB left a signal unlimited") },
        }),
        shared.polarity, shared.delay, link(member.outputs.length),
      ],
      order,
    };
  };
  const inputCount = member.inputs.length;
  const outputCount = member.outputs.length;
  const contested: Record<string, readonly Reading[]> = {
    "in.*.peq": member.peqBands.input.contested,
    "out.*.peq": member.peqBands.output.contested,
    "in.*.gate": member.gateOn.contested,
    "out.*.compressor": member.compressorOn.contested,
    "out.*.limiter": member.limiterOn.contested,
    "in.*.highPass.frequency": [{ value: { min: 20, max: 20000 }, source: "[Manual p. 14]" }],
    "out.*.highPass.frequency": [{ value: { min: 20, max: 20000 }, source: "[Manual p. 15]" }],
  };
  return {
    identity: { manufacturer: "t.racks", model: member.model, selfReport: member.selfReport, testedVersions: member.testedVersions },
    topology: {
      inputs: member.inputs.map(inputStrip),
      routing: {
        sources: member.inputs.map((_, input) => ({ kind: "strip", input })),
        fields: {
          sources: { kind: "indices", count: inputCount, exclusivity: "free" },
          levels: { kind: "each", count: inputCount, of: S.crosspoint.constraint },
        },
        evidence: verified("Matrix"),
      },
      outputs: member.outputs.map(outputStrip),
      system: [
        block({ id: "source", type: "inputSource", label: "Input Source Select", fields: { source: S.inputSource.constraint }, evidence: verified("Test tone") }),
        block({ id: "generator", type: "generator", label: "Test Tone", fields: { frequency: S.toneFrequency.constraint }, evidence: verified("Test tone") }),
        block({ id: "display", type: "display", label: "Delay Unit", fields: { delayUnit: S.delayUnit.constraint }, evidence: verified("Delay unit") }),
      ],
    },
    links: (["input", "output"] as const).map((side) => ({ side, membership: { kind: "userSelected" }, independent: ["name", "link"], evidence: verified("Link and channel copy") })),
    driver: member.driver,
    transports: [{ kind: "hid", ...member.usb, pickerName: "Dsp Process" }],
    // a hello 6 ms after the goodbye went unanswered once and was answered once; from 0.56 s on every one was
    // (captures/2026-12-26_14, 2026-12-25_02, 2026-12-26_08)
    timing: { answerTimeoutMs: 3000, restAfterGoodbyeMs: 1000 },
    unlock: { length: 4, charset: "ascii", factoryPassword: "1234", checkedBy: "unit", evidence: verified("Lock") },
    presets: {
      slots: [{ label: "F00", kind: "factory" }, ...Array.from({ length: 20 }, (_, n) => ({ label: `U${String(n + 1).padStart(2, "0")}`, kind: "user" as const }))],
      name: { maxLength: 14, charset: "ascii" },
      operations: { recall: verified("Presets"), store: verified("Presets") },
      outside: ["system.display"],
    },
    operations: member.operations,
    meters: {
      scale: { min: -110, max: 10 }, reference: "digital-full-scale", intervalMs: 310, limiting: "limiter", clipping: false,
      channels: Array.from({ length: inputCount + outputCount }, () => verified("Meters")),
    },
    capabilities: {
      unitLock: { present: true, app: "supported", evidence: verified("Lock") },
      setPassword: { present: true, app: "supported", evidence: verified("Lock") },
      pts: { present: true, app: "deliberately-unimplemented", evidence: verified("PTS") },
      slotFiles: { present: true, app: "deliberately-unimplemented", evidence: verified("Tool files") },
      deviceId: { present: true, app: "not-reachable", evidence: sourced("verified", "protocol/open.md, criterion 1: `Setting ID/IP` is read-only in the tool, the ID is set at the unit") },
      serialRemote: { present: true, app: "deliberately-unimplemented", evidence: sourced("verified", "protocol/frames.md, RS-232 remote-control set: a second protocol") },
    },
    contested,
  };
}
