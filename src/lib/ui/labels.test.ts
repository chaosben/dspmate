import { describe, expect, it } from "vitest";
import { DEVICES } from "../profiles/registry.ts";
import { describedBlocks } from "../profiles/walk.ts";
import { LABELLED_CAPABILITIES, valueLabel } from "./labels.ts";

describe.each(DEVICES)("$manufacturer $model", ({ load }) => {
  it("has a name for every option and capability", async () => {
    const profile = await load();
    const options = describedBlocks(profile).flatMap(({ fields }) => Object.values(fields).flatMap((constraint) => (constraint.kind === "enum" ? constraint.values : [])));
    expect([...new Set(options)].filter((value) => valueLabel(value, "de") === value)).toEqual([]);
    expect(Object.keys(profile.capabilities).filter((id) => !LABELLED_CAPABILITIES.has(id))).toEqual([]);
  });
});
