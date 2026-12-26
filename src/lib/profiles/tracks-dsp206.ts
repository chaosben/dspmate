/** t.racks DSP 206 — the 2-in / 6-out member of the family. */

import type { AnyDriver } from "../protocol/driver.ts";
import { tracksFamily } from "./tracks-family.ts";
import { sourced } from "./types.ts";

const verified = (section: string) => sourced("verified", `protocol/parameters.md, ${section}`);

export const profile = tracksFamily({
  model: "DSP 206",
  selfReport: { prefix: "DSP206 ", tested: ["DSP206 V0104P"] },
  testedVersions: ["V1.04P"],
  inputs: ["InA", "InB"],
  outputs: ["Out1", "Out2", "Out3", "Out4", "Out5", "Out6"],
  peqBands: {
    input: { value: 8, ...verified("PEQ"), contested: [{ value: 9, source: "[Manual p. 14, 25] (I-6)" }] },
    output: { value: 9, ...verified("PEQ"), contested: [] },
  },
  basicEq: {
    input: [50.8, 101.5, 203.1, 500, 1000, 2000, 5040, 10080],
    output: [40.3, 84.4, 176.8, 370.3, 757.9, 1590, 3320, 6810, 14250],
    evidence: sourced("verified", "F00: captures/2026-09-28_03; the tool's EQ Reset: 2026-10-01_190"),
  },
  basicDynamics: {
    gate: { threshold: -90, attack: 1, hold: 100, release: 100 },
    compressor: { threshold: 20, ratio: 1, kneeWidth: 0, attack: 50, release: 500 },
    limiter: { threshold: 20, attack: 50, release: 500 },
    evidence: sourced("verified", "F00: captures/2026-09-28_03"),
  },
  gateOn: { value: "input", ...verified("Gate"), contested: [{ value: "inputs and outputs", source: "[Manual p. 15, 20] (I-4)" }] },
  limiterOn: { value: "output", ...verified("Limiter"), contested: [{ value: "inputs and outputs", source: "[Manual p. 21] (I-5)" }] },
  compressorOn: { value: "output", ...verified("Compressor"), contested: [{ value: "absent", source: "[Manual p. 7, 15-16] (I-3)" }] },
  driver: () => import("../protocol/tracks-dsp206/driver.ts").then((module): AnyDriver => module.dsp206Driver),
  usb: { vendorId: 0x0168, productId: 0x0821, hasSerialNumber: false },
  operations: { copy: verified("Link and channel copy"), link: verified("Link and channel copy"), unlink: verified("Link and channel copy"), lockUnit: verified("Lock") },
});
