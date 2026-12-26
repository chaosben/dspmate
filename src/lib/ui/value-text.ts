/** A block's value as text, whatever its kind; for lists of changes. */

import { BLOCK_TYPES, isNumeric, type BlockTypeId, type Constraint, type ParamId, type Value } from "../catalogue/index.ts";
import { locale } from "./locale.svelte.ts";

export function valueText(type: BlockTypeId, field: string, constraint: Constraint | undefined, value: Value | undefined): string {
  if (value === undefined) return locale.t("unknown");
  const parameter = (BLOCK_TYPES[type] as Readonly<Record<string, ParamId>>)[field] ?? "gain";
  if (typeof value === "boolean") return locale.t(value ? "on" : "off");
  // without the device's limits the value stands for itself
  if (typeof value === "number") return locale.value(parameter, constraint !== undefined && isNumeric(constraint) ? constraint : { kind: "table", values: [value] }, value);
  if (typeof value === "string") return constraint?.kind === "text" ? value : locale.option(value);
  if (field === "sources") return value.map((source) => String(source + 1)).join(" + ") || locale.t("off");
  if (constraint?.kind !== "each" || !isNumeric(constraint.of)) return value.join(", ");
  const { of } = constraint;
  return value.map((entry) => locale.value("gain", of, entry)).join(" / ");
}
