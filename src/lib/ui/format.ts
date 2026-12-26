/** Numbers as the user reads and types them: canonical units, the device's resolution, no more. */

import { PARAMETERS, highest, lowest, nearest, type NumericConstraint, type ParamId, type Unit } from "../catalogue/index.ts";

export interface NumberWords {
  readonly off: string;
  number(value: number, digits: number): string;
}

/** Units a delay can be read as the distance sound covers in. */
export type LengthUnit = "m" | "ft";
/** m/s in air at about 20 °C. */
const SPEED_OF_SOUND = 343;
const METRES: Readonly<Record<LengthUnit, number>> = { m: 1, ft: 0.3048 };
const LENGTH_NAMES: Readonly<Record<string, LengthUnit>> = { m: "m", meter: "m", metre: "m", metres: "m", meters: "m", ft: "ft", feet: "ft", foot: "ft", "fuß": "ft", "'": "ft" };
const toLength = (ms: number, unit: LengthUnit): number => ((ms / 1000) * SPEED_OF_SOUND) / METRES[unit];
const toMs = (length: number, unit: LengthUnit): number => ((length * METRES[unit]) / SPEED_OF_SOUND) * 1000;

/** The first language stands for the user; without a region, or outside the US, it is metres. */
export function lengthUnitOf(languages: readonly string[]): LengthUnit {
  try {
    return new Intl.Locale(languages[0] ?? "").region === "US" ? "ft" : "m";
  } catch {
    return "m";
  }
}

const MAX_DIGITS = 3;
/** Digits after the point that a multiple of `step` can have. */
function digitsOf(step: number): number {
  for (let digits = 0; digits < MAX_DIGITS; digits += 1) if (Math.abs(step * 10 ** digits - Math.round(step * 10 ** digits)) < 1e-9) return digits;
  return MAX_DIGITS;
}
/** The digits a value has by itself, for a table's uneven rows. */
const ownDigits = (value: number): number => digitsOf(Number(value.toPrecision(6)));

export const unitOf = (parameter: ParamId): Unit | undefined => {
  const definition = PARAMETERS[parameter];
  return "unit" in definition ? definition.unit : undefined;
};

export function formatNumber(parameter: ParamId, constraint: NumericConstraint, value: number, { off, number }: NumberWords, length?: LengthUnit): string {
  const sentinel = constraint.sentinels?.find((entry) => entry.value === value);
  if (sentinel?.meaning === "off" || sentinel?.meaning === "bypass") return off;
  if (parameter === "delay.time" && length !== undefined) return `${number(toLength(value, length), 2)} ${length}`;
  const digits = constraint.kind === "range" ? digitsOf(constraint.step) : ownDigits(value);
  switch (unitOf(parameter)) {
    case "dB": {
      const places = constraint.kind === "range" ? digits : 1;
      return `${value > 0 && lowest(constraint) < 0 ? "+" : ""}${number(value, places)} ${constraint.reference ?? "dB"}`;
    }
    case "Hz": return value >= 1000 ? `${number(value / 1000, Math.min(MAX_DIGITS, ownDigits(value / 1000)))} kHz` : `${number(value, digits)} Hz`;
    case "ms": return value >= 1000 ? `${number(value / 1000, Math.max(1, ownDigits(value / 1000)))} s` : `${number(value, digits)} ms`;
    case "%": return `${number(value, digits)} %`;
    case "ratio": {
      const share = Number.isFinite(value) ? number(value, digits) : "∞";
      return parameter === "agc.expansion.ratio" ? `1:${share}` : `${share}:1`;
    }
    default: return number(value, digits);
  }
}

/**
 * What the user typed, as the nearest value the device can take. Comma and point are both decimal signs —
 * nothing here is long enough to need a thousands separator. A bare number is in the unit shown; a delay also
 * takes the others, by name. `undefined`: not a number.
 */
export function parseNumber(parameter: ParamId, constraint: NumericConstraint, typed: string, length?: LengthUnit): number | undefined {
  const text = typed.trim().toLowerCase().replace(",", ".").replace("−", "-");
  if (["off", "aus"].includes(text)) return constraint.sentinels?.find((entry) => entry.meaning === "off")?.value;
  const unit = unitOf(parameter);
  if (unit === "ratio" && /^(1:)?(∞|inf)/.test(text)) return nearest(constraint, highest(constraint));
  const match = /^(?:1:(?=\d))?([+-]?(?:\d+\.?\d*|\.\d+))\s*([a-zß%']*)(?::1)?$/.exec(text);
  if (match === null) return undefined;
  const [, digits, suffix = ""] = match;
  const number = Number(digits);
  if (parameter === "delay.time") {
    const named = suffix === "" ? length : LENGTH_NAMES[suffix];
    if (named !== undefined) return nearest(constraint, toMs(number, named));
  }
  if (unit === "Hz" && (suffix === "k" || suffix === "khz")) return nearest(constraint, number * 1000);
  if (unit === "ms" && suffix === "s") return nearest(constraint, number * 1000);
  const known: Partial<Record<Unit, readonly string[]>> = { dB: ["db", "dbu"], Hz: ["hz"], ms: ["ms"], "%": ["%"] };
  return suffix === "" || (unit !== undefined && known[unit]?.includes(suffix)) ? nearest(constraint, number) : undefined;
}
