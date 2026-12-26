/** Arithmetic on numeric constraints: neighbours, nearest value, and where a value sits on a control. */

import type { Constraint } from "./constraints.ts";

export type NumericConstraint = Extract<Constraint, { kind: "range" | "table" }>;
export const isNumeric = (constraint: Constraint): constraint is NumericConstraint => constraint.kind === "range" || constraint.kind === "table";

const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value));
/** Drops what floating point adds to a multiple of a decimal step. */
const tidy = (value: number): number => Number(value.toPrecision(10));

export const lowest = (constraint: NumericConstraint): number => (constraint.kind === "range" ? constraint.min : constraint.values[0] ?? 0);
export const highest = (constraint: NumericConstraint): number => (constraint.kind === "range" ? constraint.max : constraint.values.at(-1) ?? 0);

function indexIn(values: readonly number[], value: number): number {
  let best = 0;
  values.forEach((entry, n) => {
    const at = values[best] ?? 0;
    // an infinite entry is only near to itself
    if (entry === value || (Number.isFinite(entry) && Math.abs(entry - value) < Math.abs(at - value))) best = n;
  });
  return best;
}

/** The value the device can take that lies closest; beyond the ends, the end. */
export function nearest(constraint: NumericConstraint, value: number): number {
  if (constraint.kind === "table") return constraint.values[indexIn(constraint.values, value)] ?? 0;
  const { min, max, step } = constraint;
  return clamp(tidy(min + Math.round((clamp(value, min, max) - min) / step) * step), min, max);
}

/** `count` grid steps up or down, stopping at the ends. */
export function stepped(constraint: NumericConstraint, value: number, count: number): number {
  if (constraint.kind === "table") {
    const { values } = constraint;
    return values[clamp(indexIn(values, value) + count, 0, values.length - 1)] ?? value;
  }
  return nearest(constraint, value + count * constraint.step);
}

/**
 * How values spread over a control's travel. A table goes by its rows, which already have the maker's
 * spacing. A range over many decades goes by ratio; one that also starts at zero gets a cubic travel.
 */
type Taper = "linear" | "log" | "cubic";
const WIDE = 50;
const taperOf = ({ min, max }: Extract<NumericConstraint, { kind: "range" }>): Taper =>
  min > 0 && max / min >= WIDE ? "log" : min === 0 && max > WIDE * 4 ? "cubic" : "linear";

/** 0 at the low end of the control's travel, 1 at the high end. */
export function positionOf(constraint: NumericConstraint, value: number): number {
  if (constraint.kind === "table") return constraint.values.length < 2 ? 0 : indexIn(constraint.values, value) / (constraint.values.length - 1);
  const { min, max } = constraint;
  const inside = clamp(value, min, max);
  switch (taperOf(constraint)) {
    case "log": return Math.log(inside / min) / Math.log(max / min);
    case "cubic": return Math.cbrt(inside / max);
    default: return (inside - min) / (max - min);
  }
}

export function valueAt(constraint: NumericConstraint, position: number): number {
  const at = clamp(position, 0, 1);
  if (constraint.kind === "table") return constraint.values[Math.round(at * (constraint.values.length - 1))] ?? 0;
  const { min, max } = constraint;
  switch (taperOf(constraint)) {
    case "log": return nearest(constraint, min * (max / min) ** at);
    case "cubic": return nearest(constraint, max * at ** 3);
    default: return nearest(constraint, min + at * (max - min));
  }
}
