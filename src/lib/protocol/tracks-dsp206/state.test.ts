/**
 * Golden test for the DSP 206 state image: the image of `F00` read by
 * captures/2026-09-28_07_recall_f00_ok.log (the run's reference image, the
 * `24` answers at lines 109…145), decoded field by field against what the tool showed in `F00` (open.md, *GUI inventory*) and
 * against the layout in parameters.md. That every image of the corpus decodes and re-encodes to itself,
 * and that each one follows from the one before it, is the corpus test's job.
 */

import { describe, expect, it } from "vitest";
import { formatHex, parseHex } from "../hex.ts";
import { DYNAMICS_THRESHOLD, EQ_GAIN, GATE_THRESHOLD, displayedHz, gainDb } from "./scaling.ts";
import { physicalToRaw } from "../scaling.ts";
import { IMAGE_LENGTH, UNEXPLAINED_OFFSETS, decodeImage, encodeImage, type DeviceState } from "./state.ts";
import { applyRequest, applyToSlots } from "./apply.ts";

const F00 = parseHex([
  "ff 00 44 65 66 61 75 6c 74 20 50 72 65 73 65 74 49 6e 41 00 00 00 00 00 00 00 63 00 63 00 00 00",
  "78 00 78 00 78 00 78 00 78 00 78 00 78 00 78 00 78 00 78 00 78 00 78 00 78 00 78 00 78 00 78 00",
  "78 00 78 00 78 00 78 00 78 00 78 00 78 00 78 00 78 00 78 00 78 00 78 00 78 00 78 00 78 00 78 00",
  "29 00 23 00 78 00 47 00 23 00 78 00 65 00 23 00 78 00 8c 00 23 00 78 00 aa 00 23 00 78 00 c8 00",
  "23 00 78 00 f0 00 23 00 78 00 0e 01 23 00 00 00 2c 01 00 00 18 01 00 00 00 00 01 00 49 6e 42 00",
  "00 00 00 00 00 00 63 00 63 00 00 00 78 00 78 00 78 00 78 00 78 00 78 00 78 00 78 00 78 00 78 00",
  "78 00 78 00 78 00 78 00 78 00 78 00 78 00 78 00 78 00 78 00 78 00 78 00 78 00 78 00 78 00 78 00",
  "78 00 78 00 78 00 78 00 78 00 78 00 29 00 23 00 78 00 47 00 23 00 78 00 65 00 23 00 78 00 8c 00",
  "23 00 78 00 aa 00 23 00 78 00 c8 00 23 00 78 00 f0 00 23 00 78 00 0e 01 23 00 00 00 2c 01 00 00",
  "18 01 00 00 00 00 02 00 4f 75 74 31 00 00 00 00 01 00 18 01 18 01 00 00 2c 01 00 00 78 00 1f 00",
  "23 00 78 00 3f 00 23 00 78 00 5f 00 23 00 78 00 7f 00 23 00 78 00 9e 00 23 00 78 00 be 00 23 00",
  "78 00 de 00 23 00 78 00 fd 00 23 00 78 00 1d 01 23 00 00 00 31 00 f3 01 00 00 dc 00 31 00 f3 01",
  "00 00 dc 00 18 01 00 00 00 00 01 00 4f 75 74 32 00 00 00 00 02 00 18 01 18 01 00 00 2c 01 00 00",
  "78 00 1f 00 23 00 78 00 3f 00 23 00 78 00 5f 00 23 00 78 00 7f 00 23 00 78 00 9e 00 23 00 78 00",
  "be 00 23 00 78 00 de 00 23 00 78 00 fd 00 23 00 78 00 1d 01 23 00 00 00 31 00 f3 01 00 00 dc 00",
  "31 00 f3 01 00 00 dc 00 18 01 00 00 00 00 02 00 4f 75 74 33 00 00 00 00 01 00 18 01 18 01 00 00",
  "2c 01 00 00 78 00 1f 00 23 00 78 00 3f 00 23 00 78 00 5f 00 23 00 78 00 7f 00 23 00 78 00 9e 00",
  "23 00 78 00 be 00 23 00 78 00 de 00 23 00 78 00 fd 00 23 00 78 00 1d 01 23 00 00 00 31 00 f3 01",
  "00 00 dc 00 31 00 f3 01 00 00 dc 00 18 01 00 00 00 00 04 00 4f 75 74 34 00 00 00 00 02 00 18 01",
  "18 01 00 00 2c 01 00 00 78 00 1f 00 23 00 78 00 3f 00 23 00 78 00 5f 00 23 00 78 00 7f 00 23 00",
  "78 00 9e 00 23 00 78 00 be 00 23 00 78 00 de 00 23 00 78 00 fd 00 23 00 78 00 1d 01 23 00 00 00",
  "31 00 f3 01 00 00 dc 00 31 00 f3 01 00 00 dc 00 18 01 00 00 00 00 08 00 4f 75 74 35 00 00 00 00",
  "01 00 18 01 18 01 00 00 2c 01 00 00 78 00 1f 00 23 00 78 00 3f 00 23 00 78 00 5f 00 23 00 78 00",
  "7f 00 23 00 78 00 9e 00 23 00 78 00 be 00 23 00 78 00 de 00 23 00 78 00 fd 00 23 00 78 00 1d 01",
  "23 00 00 00 31 00 f3 01 00 00 dc 00 31 00 f3 01 00 00 dc 00 18 01 00 00 00 00 10 00 4f 75 74 36",
  "00 00 00 00 02 00 18 01 18 01 00 00 2c 01 00 00 78 00 1f 00 23 00 78 00 3f 00 23 00 78 00 5f 00",
  "23 00 78 00 7f 00 23 00 78 00 9e 00 23 00 78 00 be 00 23 00 78 00 de 00 23 00 78 00 fd 00 23 00",
  "78 00 1d 01 23 00 00 00 31 00 f3 01 00 00 dc 00 31 00 f3 01 00 00 dc 00 18 01 00 00 00 00 20 00",
  "00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 01 00 00 00 00 00 00 00",
].join(" "));

const ascii = (bytes: Uint8Array): string => String.fromCharCode(...bytes).replace(/\0+$/, "");

function f00(): DeviceState {
  const state = decodeImage(F00);
  if (!state.ok) throw new Error(state.error.message);
  return state.value;
}

describe("the F00 image (2026-09-28_07)", () => {
  it("is 928 bytes and re-encodes to itself", () => {
    expect(F00).toHaveLength(IMAGE_LENGTH);
    expect(formatHex(encodeImage(f00()))).toBe(formatHex(F00));
  });

  it("names the preset and the channels — header 0x002, records at 0x010 / 0x09c / 0x128 + 100·n", () => {
    const state = f00();
    expect(ascii(state.presetName)).toBe("Default Preset");
    expect(state.stored).toBe(false);
    expect(state.inputs.map((input) => ascii(input.name))).toEqual(["InA", "InB"]);
    expect(state.outputs.map((output) => ascii(output.name))).toEqual(["Out1", "Out2", "Out3", "Out4", "Out5", "Out6"]);
  });

  it("holds every fader at +0.0dB, Normal, unmuted, no delay", () => {
    for (const channel of [...f00().inputs, ...f00().outputs]) {
      expect(gainDb(channel.gain)).toBe(0);
      expect(channel.inverted).toBe(false);
      expect(channel.muted).toBe(false);
      expect(channel.delay).toBe(0);
      expect(channel.eqBypassed).toBe(false);
    }
  });

  it("routes Out1/3/5 from InA and Out2/4/6 from InB, every crosspoint at +0.0dB", () => {
    const state = f00();
    expect(state.outputs.map((output) => output.sources)).toEqual([1, 2, 1, 2, 1, 2]);
    for (const output of state.outputs) expect(output.crosspoint).toEqual([280, 280]);
  });

  it("links nothing: each channel's mask is its own bit", () => {
    const state = f00();
    expect(state.inputs.map((input) => input.linkMask)).toEqual([1, 2]);
    expect(state.outputs.map((output) => output.linkMask)).toEqual([1, 2, 4, 8, 16, 32]);
  });

  it("bypasses every HP/LP (type 00) at 19.7Hz / 20.16KHz", () => {
    for (const channel of [...f00().inputs, ...f00().outputs]) {
      expect(channel.highPass).toEqual({ index: 0, type: 0 });
      expect(channel.lowPass).toEqual({ index: 300, type: 0 });
    }
  });

  it("holds the PEQ defaults: 0.0dB, Q 3.00, Peak, active; inputs 50.8 Hz…10.08 kHz, outputs 40.3 Hz…14.25 kHz", () => {
    const state = f00();
    for (const channel of [...state.inputs, ...state.outputs]) {
      for (const band of channel.peq) expect([band.gain, band.q, band.type, band.bypassed]).toEqual([physicalToRaw(EQ_GAIN, 0), 35, 0, false]);
    }
    const input = state.inputs[0].peq;
    expect(input).toHaveLength(8);
    expect(displayedHz(input[0]?.index ?? -1)).toBe(50.8);
    expect(displayedHz(input[7]?.index ?? -1)).toBe(10080);
    const output = state.outputs[0]?.peq ?? [];
    expect(output).toHaveLength(9);
    expect(displayedHz(output[0]?.index ?? -1)).toBe(40.3);
    expect(displayedHz(output[8]?.index ?? -1)).toBe(14250);
  });

  it("holds the GEQ flat and active on both inputs", () => {
    for (const input of f00().inputs) {
      expect(input.geq).toHaveLength(31);
      expect(new Set(input.geq)).toEqual(new Set([120]));
      expect(input.geqBypassed).toBe(false);
    }
  });

  it("holds the dynamics defaults: gate -90.0dB 1ms 100ms 100ms; comp and limiter +20.0dB 50ms 500ms", () => {
    const state = f00();
    for (const input of state.inputs) {
      expect(input.gate).toEqual({ attack: 0, release: 99, hold: 99, threshold: physicalToRaw(GATE_THRESHOLD, -90) });
    }
    for (const output of state.outputs) {
      expect(output.compressor).toEqual({ ratio: 0, attack: 49, release: 499, knee: 0, threshold: physicalToRaw(DYNAMICS_THRESHOLD, 20) });
      expect(output.limiter).toEqual({ attack: 49, release: 499, threshold: physicalToRaw(DYNAMICS_THRESHOLD, 20) });
    }
  });

  it("holds the globals: delay unit m, test tone Analog Input at 20Hz", () => {
    const state = f00();
    expect(state.delayUnit).toBe(1);
    expect(state.testTone).toEqual({ mode: 0, frequency: 0 });
  });

  it("carries the unexplained bytes as read: 0x000 = ff, every other one 00", () => {
    const state = f00();
    expect(state.unexplained.size).toBe(UNEXPLAINED_OFFSETS.length);
    for (const [offset, value] of state.unexplained) expect(value).toBe(offset === 0x000 ? 0xff : 0x00);
  });
});

describe("a write lands where the image reads it, and nowhere else", () => {
  // The closing-connect method in miniature: apply one write to F00 and compare bytes.
  const changed = (after: DeviceState): string[] => {
    const bytes = encodeImage(after);
    return [...bytes.keys()].filter((offset) => bytes[offset] !== F00[offset]).map((offset) => offset.toString(16).padStart(3, "0"));
  };

  it("Out1 gain +0.1 dB (2026-09-28_08) moves 0x184 only", () => {
    const after = applyRequest(f00(), { kind: "gain", channel: 2, raw: 281 });
    expect(after && changed(after)).toEqual(["184"]);
  });

  it("the delay unit ms (2026-10-01_341, read back _343) moves 0x398 only", () => {
    const after = applyRequest(f00(), { kind: "delayUnit", unit: 0 });
    expect(after && changed(after)).toEqual(["398"]);
  });

  it("an Out6 PEQ band 5 bypass moves the band's mask bit at 0x392 only", () => {
    const after = applyRequest(f00(), { kind: "peqBand", channel: 7, band: 4, gain: 120, index: 158, q: 35, type: 0, bypassed: 1 });
    expect(after && changed(after)).toEqual(["392"]);
  });

  it("predicts a recall only of a slot it has seen, and keeps the delay unit across it", () => {
    expect(applyRequest(f00(), { kind: "recall", slot: 20 })).toBeUndefined();
    const working = applyRequest(applyRequest(f00(), { kind: "gain", channel: 2, raw: 281 }) as DeviceState, { kind: "delayUnit", unit: 0 }) as DeviceState;
    const recalled = applyRequest(working, { kind: "recall", slot: 0 }, new Map([[0, F00]]));
    expect(recalled && changed(recalled)).toEqual(["398"]);
  });

  it("a store names the working header and copies the working state into the slot, marked stored", () => {
    const name = new TextEncoder().encode("Test          ");
    const named = applyRequest(f00(), { kind: "storeName", name }) as DeviceState;
    expect(changed(named).every((offset) => parseInt(offset, 16) >= 0x002 && parseInt(offset, 16) < 0x010)).toBe(true);
    expect(formatHex(encodeImage(named).subarray(0x002, 0x010))).toBe(formatHex(name));
    const slots = applyToSlots(new Map(), named, { kind: "store", slot: 19 });
    expect(applyRequest(named, { kind: "store", slot: 19 })).toBe(named);
    const slot = slots.get(19);
    expect(slot?.[0x001]).toBe(0xff);
    expect(formatHex(slot?.subarray(0x002, 0x010) ?? new Uint8Array())).toBe(formatHex(name));
  });

  it("a slot write patches the slot, not the working state, and not 0x39d on (2026-10-01_298 → _304)", () => {
    const block = (fill: number): Uint8Array => new Uint8Array(50).fill(fill);
    let slots = applyToSlots(new Map(), f00(), { kind: "slotWrite", block: 1, slot: 18, bytes: block(7) });
    expect(slots.has(19)).toBe(false);
    slots = applyToSlots(new Map([[19, F00]]), f00(), { kind: "slotWrite", block: 18, slot: 18, bytes: block(0x0d) });
    const image = slots.get(19);
    expect([image?.[900], image?.[0x39c], image?.[0x39d], image?.[0x39e]]).toEqual([0x0d, 0x0d, F00[0x39d], F00[0x39e]]);
    expect(applyRequest(f00(), { kind: "slotWrite", block: 18, slot: 18, bytes: block(0x0d) })).toEqual(f00());
  });

  it("a gain write to a link leader sets the members' gain (2026-10-01_102, read back _104); any other leader write is not predicted", () => {
    const linked = applyRequest(f00(), { kind: "linkMask", channel: 0, mask: 0x03 }) as DeviceState;
    const after = applyRequest(linked, { kind: "gain", channel: 0, raw: 281 });
    expect([after?.inputs[0].gain, after?.inputs[1].gain]).toEqual([281, 281]);
    expect(applyRequest(linked, { kind: "mute", channel: 0, on: 1 })).toBeUndefined();
  });

  it("does not predict the reboot that ends a Download: the delay unit after it is not predictable (2026-10-02_88, _109)", () => {
    expect(applyRequest(f00(), { kind: "reboot" }, new Map([[0, F00]]))).toBeUndefined();
  });

  it("a channel copy carries every block but the name, the link mask and the matrix row — 2026-10-01_417, _418, _438, _439", () => {
    const before = f00();
    const out1 = before.outputs[0];
    const in1 = before.inputs[0];
    if (out1 === undefined) throw new Error("no Out1");
    const changed: DeviceState = {
      ...before,
      inputs: [{ ...in1, delay: 7, geqBypassed: true, name: new TextEncoder().encode("SOURCE  ") }, before.inputs[1]],
      outputs: [{ ...out1, delay: 1, sources: 2, crosspoint: [100, 100], limiter: { ...out1.limiter, threshold: 219 } }, ...before.outputs.slice(1)],
    };
    const outCopy = applyRequest(changed, { kind: "copy", source: 2, destination: 3 });
    const out2 = outCopy?.outputs[1];
    expect([out2?.delay, out2?.limiter.threshold]).toEqual([1, 219]);
    expect([out2?.sources, out2?.crosspoint, formatHex(out2?.name ?? new Uint8Array())]).toEqual([
      before.outputs[1]?.sources, before.outputs[1]?.crosspoint, formatHex(before.outputs[1]?.name ?? new Uint8Array()),
    ]);
    const inCopy = applyRequest(changed, { kind: "copy", source: 0, destination: 1 });
    expect([inCopy?.inputs[1].delay, inCopy?.inputs[1].geqBypassed]).toEqual([7, true]);
    expect(formatHex(inCopy?.inputs[1].name ?? new Uint8Array())).toBe(formatHex(before.inputs[1].name));
  });
});
