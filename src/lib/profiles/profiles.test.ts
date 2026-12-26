/** Every profile held against its driver and against the catalogue. */

import { beforeAll, describe, expect, it } from "vitest";
import { BLOCK_TYPES, PARAMETERS, type BlockValues, type Constraint } from "../catalogue/index.ts";
import type { AnyDriver } from "../protocol/driver.ts";
import { SCALES as I2600 } from "../protocol/phonic-i2600/index.ts";
import { SCALES as DSP206 } from "../protocol/tracks-dsp206/index.ts";
import { DEVICES } from "./registry.ts";
import { agcOrderHolds, clampAgcThreshold } from "./tool-rules.ts";
import type { AlternativeGroup, DeviceProfile } from "./types.ts";
import { describedBlocks } from "./walk.ts";

const parameterOf = (type: keyof typeof BLOCK_TYPES, name: string) => PARAMETERS[(BLOCK_TYPES[type] as Record<string, keyof typeof PARAMETERS>)[name] ?? "gain"];

function problemOf(constraint: Constraint, type: keyof typeof BLOCK_TYPES, name: string): string | undefined {
  const parameter = parameterOf(type, name);
  switch (constraint.kind) {
    case "range":
      if (parameter.kind !== "numeric") return "a range on a parameter without a unit";
      return constraint.min < constraint.max && constraint.step > 0 && constraint.step <= constraint.max - constraint.min ? undefined : "an impossible range";
    case "table":
      if (parameter.kind !== "numeric") return "a table on a parameter without a unit";
      return new Set(constraint.values).size === constraint.values.length && constraint.values.length > 1 ? undefined : "repeated rows";
    case "enum":
      if (parameter.kind !== "enum") return "names on a parameter that has none";
      return constraint.values.every((value) => (parameter.values as readonly string[]).includes(value)) ? undefined : "a name the catalogue does not know";
    case "boolean":
      return parameter.kind === "boolean" ? undefined : "a flag on a parameter that is none";
    case "text":
      return parameter.kind === "text" ? undefined : "a text on a parameter that is none";
    default:
      return parameter.kind === "list" ? undefined : "a list on a parameter that is none";
  }
}

describe.each(DEVICES)("$manufacturer $model", ({ manufacturer, model, load }) => {
  let profile: DeviceProfile;
  let driver: AnyDriver;
  beforeAll(async () => {
    profile = await load();
    if (profile.driver === undefined) throw new Error("no driver");
    driver = await profile.driver();
  });

  it("is registered under its own name", () => {
    expect(profile.identity).toMatchObject({ manufacturer, model });
  });

  it("describes exactly the blocks and fields the driver covers", () => {
    const described = Object.fromEntries(describedBlocks(profile).map(({ path, fields }) => [path, Object.keys(fields).sort()]));
    const covered = Object.fromEntries(Object.entries(driver.coverage).map(([path, fields]) => [path, Object.keys(fields).sort()]));
    expect(described).toEqual(covered);
  });

  it("states only plausible constraints, in the catalogue's terms", () => {
    const problems = describedBlocks(profile).flatMap(({ path, type, fields }) =>
      Object.entries(fields).flatMap(([name, constraint]) => {
        const problem = problemOf(constraint, type, name);
        return problem === undefined ? [] : [`${path}.${name}: ${problem}`];
      }));
    expect(problems).toEqual([]);
  });

  it("partitions the selector of every alternative group", () => {
    const { inputs, outputs, system } = profile.topology;
    const groups = [...inputs.flatMap((strip) => strip.chain), ...outputs.flatMap((strip) => strip.chain), ...system]
      .filter((slot): slot is AlternativeGroup => slot.kind === "alternative");
    for (const { block, selector, members } of groups) {
      const constraint = (block.fields as Record<string, Constraint>)[selector];
      if (constraint?.kind !== "enum") throw new Error(`${block.id} selects on something that is no enum`);
      expect(members.flatMap((member) => member.covers).sort()).toEqual([...constraint.values].sort());
    }
  });

  it("offers the driver's operations and no other", () => {
    const offered = [...Object.keys(profile.presets.operations), ...Object.keys(profile.operations)];
    expect(offered.sort()).toEqual([...driver.operations].sort());
  });

  it("disputes only what it describes", () => {
    const paths = ["presets", ...describedBlocks(profile).flatMap(({ path, fields }) => [path, ...Object.keys(fields).map((name) => `${path}.${name}`)])];
    const unknown = Object.keys(profile.contested).filter((pattern) => {
      const matcher = new RegExp(`^${pattern.replaceAll(".", "\\.").replaceAll("*", "\\d+")}$`);
      return !paths.some((path) => matcher.test(path));
    });
    expect(unknown).toEqual([]);
  });

  it("has basic values for every parametric band, all on the device's grid", () => {
    const strips = [["in", profile.topology.inputs], ["out", profile.topology.outputs]] as const;
    const equalizers = strips.flatMap(([side, list]) => list.flatMap((strip, n) => strip.chain
      .flatMap((slot) => (slot.kind === "block" ? [slot] : slot.members.flatMap((member) => member.blocks)))
      .flatMap(({ id, items }) => (items?.type === "peqBand" ? [{ path: `${side}.${n}.${id}`, items }] : []))));
    expect(equalizers).toHaveLength(strips.flatMap(([, list]) => list).length);
    for (const { path, items } of equalizers) {
      expect(items.basic?.values).toHaveLength(items.count);
      items.basic?.values.forEach((values, n) => {
        const state = driver.edit(driver.blank(), { path: `${path}.${n}`, values });
        expect(state.ok && driver.view(state.value)[`${path}.${n}`]).toEqual(values);
      });
    }
  });

  it("has basic values for every dynamics block: all fields but its switch, on the device's grid", () => {
    const strips = [["in", profile.topology.inputs], ["out", profile.topology.outputs]] as const;
    const blocks = strips.flatMap(([side, list]) => list.flatMap((strip, n) => strip.chain
      .flatMap((slot) => (slot.kind === "block" && ["noiseGate", "agc", "compressor", "limiter"].includes(slot.type) ? [{ path: `${side}.${n}.${slot.id}`, slot }] : []))));
    expect(blocks.length).toBeGreaterThan(0);
    for (const { path, slot } of blocks) {
      const values: BlockValues = slot.basic?.values ?? {};
      expect(Object.keys(values).sort()).toEqual(Object.keys(slot.fields).filter((field) => field !== slot.bypass?.field).sort());
      const state = driver.edit(driver.blank(), { path, values });
      expect(state.ok && driver.view(state.value)[path]).toMatchObject(values);
    }
  });

  it("has one meter per channel and unique slot labels", () => {
    expect(profile.meters.channels).toHaveLength(profile.topology.inputs.length + profile.topology.outputs.length);
    expect(new Set(profile.presets.slots.map((slot) => slot.label)).size).toBe(profile.presets.slots.length);
  });
});

describe("scales", () => {
  /** Every raw value a scale knows comes back from its canonical value: undo and files depend on it. */
  const numeric = Object.entries({ ...prefixed("i2600", I2600), ...prefixed("dsp206", DSP206) }).filter(([, scale]) =>
    ["range", "table", "enum"].includes(scale.constraint.kind) && typeof (scale as unknown as { view(raw: unknown): unknown }).view(20) !== "object");

  function prefixed(device: string, scales: Readonly<Record<string, { readonly constraint: Constraint }>>) {
    return Object.fromEntries(Object.entries(scales).map(([name, scale]) => [`${device} ${name}`, scale]));
  }

  it.each(numeric)("%s returns every raw value", (name, scale) => {
    const { view, raw } = scale as unknown as { view(raw: number): string | number | undefined; raw(value: unknown): number };
    if (name === "i2600 delay") return; // two raw fields, below
    const known = Array.from({ length: 65536 }, (_, n) => n).filter((n) => view(n) !== undefined);
    expect(known.length).toBeGreaterThan(1);
    expect(known.filter((n) => raw(view(n)) !== n)).toEqual([]);
    expect(() => raw(undefined)).toThrow(RangeError);
    expect(() => raw(Number.NaN)).toThrow(RangeError);
  });

  it("i2600 delay returns every pair of fields", () => {
    const wrong: string[] = [];
    // 48 fine steps are 0.9984 ms, so only the pair at the very end uses the last one
    for (let coarse = 0; coarse <= 598; coarse += 1) {
      for (let fine = 0; fine <= 48; fine += 1) {
        const back = I2600.delay.raw(I2600.delay.view({ coarse, fine }) ?? 0);
        if (back.coarse !== coarse || back.fine !== fine) wrong.push(`${coarse}+${fine}`);
      }
    }
    expect(wrong).toEqual([]);
  });

  it("snaps to the grid and refuses what is beyond it", () => {
    expect(DSP206.gain.view(DSP206.gain.raw(-19.96))).toBe(-20);
    expect(DSP206.gain.view(DSP206.gain.raw(-30.2))).toBe(-30);
    expect(() => DSP206.gain.raw(12.1)).toThrow(RangeError);
    expect(DSP206.ratio.raw(Number.POSITIVE_INFINITY)).toBe(15);
    expect(I2600.peqFrequency.raw(1000.4)).toBe(1000);
  });

  it("stores the tool's own code page and refuses what it lacks", () => {
    const name = DSP206.name.raw("Ä€ öß");
    expect([...name]).toEqual([0xc4, 0x80, 0x20, 0xf6, 0xdf, 0, 0, 0]);
    expect(DSP206.name.view(name)).toBe("Ä€ öß");
    expect(() => DSP206.name.raw("日本")).toThrow(RangeError);
    expect(() => DSP206.name.raw("123456789")).toThrow(RangeError);
  });
});

describe("the AGC threshold order", () => {
  const values = { expThreshold: -54, holdThreshold: -29, cmpThreshold: 6 };

  it("stops the moved threshold one step inside its neighbour, as the tool does (2026-09-08_64, _67, _68)", () => {
    expect(clampAgcThreshold({ ...values, expThreshold: -30 }, "holdThreshold", -34)).toBe(-29);
    expect(clampAgcThreshold({ ...values, cmpThreshold: -14 }, "holdThreshold", 15)).toBe(-15);
    expect(clampAgcThreshold({ ...values, holdThreshold: -15 }, "expThreshold", -4)).toBe(-16);
  });
  it("recognises a state that already breaks it", () => {
    expect(agcOrderHolds(values)).toBe(true);
    expect(agcOrderHolds({ ...values, holdThreshold: 10 })).toBe(false);
  });
});
