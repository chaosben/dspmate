/**
 * Device state ⇄ canonical block values, written once per driver as a table.
 *
 * A **scale** converts one raw value and knows the constraint that follows from its law, so a profile derives
 * its limits instead of repeating them. A **lens** says where the raw value sits in the driver's state. A
 * table maps every block path to its fields; viewing, editing, restoring and coverage all read that table.
 */

import type { BlockChange, BlockValues, CanonicalState, Constraint, Value } from "../catalogue/index.ts";
import { fail, ok, type Result } from "./result.ts";
import { type AffineScaling, type TableScaling, physicalRange, rawToPhysical } from "./scaling.ts";

// --- lenses --------------------------------------------------------------------------------------

export interface Lens<S, T> {
  readonly get: (state: S) => T;
  readonly set: (state: S, value: T) => S;
}

export const whole = <S>(): Lens<S, S> => ({ get: (state) => state, set: (_, value) => value });

export const at = <S, T, K extends keyof T>(outer: Lens<S, T>, key: K): Lens<S, T[K]> => ({
  get: (state) => outer.get(state)[key],
  set(state, value) {
    const from = outer.get(state);
    // a fixed-length list is addressed by key as well and has to stay a list
    const copy = (Array.isArray(from) ? [...from] : { ...from }) as T;
    copy[key] = value;
    return outer.set(state, copy);
  },
});

export const nth = <S, T>(outer: Lens<S, readonly T[]>, index: number): Lens<S, T> => ({
  get(state) {
    const entry = outer.get(state)[index];
    if (entry === undefined) throw new RangeError(`entry ${index} does not exist`);
    return entry;
  },
  set: (state, value) => outer.set(state, outer.get(state).map((entry, n) => (n === index ? value : entry))),
});

// --- scales --------------------------------------------------------------------------------------

export interface Scale<R, V extends Value = Value> {
  readonly constraint: Constraint;
  /** `undefined`: the device holds a raw value nobody has given a meaning. */
  view(raw: R): V | undefined;
  /** Snaps to the device's grid; throws a `RangeError` beyond it. */
  raw(value: V): R;
}

/** Removes binary rounding noise; far finer than any step of any device. */
const tidy = (value: number): number => Math.round(value * 1e6) / 1e6;

function numberOf(value: unknown): number {
  if (typeof value !== "number" || Number.isNaN(value)) throw new RangeError("not a number");
  return value;
}

/** `perUnit`: canonical units in one unit of the law, e.g. 1000 for a law in seconds. */
export function affine(law: AffineScaling, perUnit = 1): Scale<number, number> {
  const { min, max } = physicalRange(law);
  const known = (raw: number): boolean => raw >= law.rawMin && raw <= law.rawMax;
  return {
    constraint: { kind: "range", min: tidy(min * perUnit), max: tidy(max * perUnit), step: tidy(law.step * perUnit) },
    view: (raw) => (known(raw) ? tidy(rawToPhysical(law, raw) * perUnit) : undefined),
    raw(value) {
      const raw = Math.round((numberOf(value) / perUnit) * law.factor + law.offset);
      if (!known(raw)) throw new RangeError(`${value} is outside ${tidy(min * perUnit)}…${tidy(max * perUnit)}`);
      return raw;
    },
  };
}

/** Rows in raw order from raw 0; a value snaps to its nearest row, but not from beyond the ends. */
export function rows(values: readonly number[]): Scale<number, number> {
  const tidied = values.map(tidy);
  const min = Math.min(...tidied);
  const max = Math.max(...tidied);
  return {
    constraint: { kind: "table", values: tidied },
    view: (raw) => tidied[raw],
    raw(value) {
      if (numberOf(value) < min || value > max) throw new RangeError(`${value} is outside ${min}…${max}`);
      const exact = tidied.indexOf(value);
      if (exact >= 0) return exact;
      return tidied.reduce((best, row, n) => (Math.abs(row - value) < Math.abs((tidied[best] ?? 0) - value) ? n : best), 0);
    },
  };
}

export const table = (law: TableScaling, perUnit = 1): Scale<number, number> => rows(law.values.map((value) => value * perUnit));

/** Canonical names in raw order from raw 0. */
export function names<const T extends string>(values: readonly T[]): Scale<number, T> {
  return {
    constraint: { kind: "enum", values },
    view: (raw) => values[raw],
    raw(value) {
      const raw = values.indexOf(value);
      if (raw < 0) throw new RangeError(`"${String(value)}" is not offered here`);
      return raw;
    },
  };
}

const isBoolean = (value: unknown): boolean => {
  if (typeof value !== "boolean") throw new RangeError("neither true nor false");
  return value;
};
export const flag: Scale<boolean, boolean> = { constraint: { kind: "boolean" }, view: (raw) => raw, raw: isBoolean };

export const POLARITY: Scale<boolean, "normal" | "inverted"> = {
  constraint: { kind: "enum", values: ["normal", "inverted"] },
  view: (raw) => (raw ? "inverted" : "normal"),
  raw(value) {
    if (value !== "normal" && value !== "inverted") throw new RangeError(`"${String(value)}" is not a polarity`);
    return value === "inverted";
  },
};

/** The code points windows-1252 puts at `80`…`9f`; the rest of it is Latin-1. `0` = unassigned. */
const CP1252_HIGH = [
  0x20ac, 0, 0x201a, 0x0192, 0x201e, 0x2026, 0x2020, 0x2021, 0x02c6, 0x2030, 0x0160, 0x2039, 0x0152, 0, 0x017d, 0,
  0, 0x2018, 0x2019, 0x201c, 0x201d, 0x2022, 0x2013, 0x2014, 0x02dc, 0x2122, 0x0161, 0x203a, 0x0153, 0, 0x017e, 0x0178,
];
const codePoint = (byte: number): number => (byte >= 0x80 && byte < 0xa0 ? CP1252_HIGH[byte - 0x80] || byte : byte);

/** Fixed-length text, padded with `pad`; trailing `00` and spaces are not part of the text. */
export function text(length: number, charset: "ascii" | "windows-1252", pad: number): Scale<Uint8Array, string> {
  return {
    constraint: { kind: "text", maxLength: length, charset },
    view: (raw) => String.fromCodePoint(...Array.from(raw, codePoint)).replace(/[\0 ]+$/, ""),
    raw(value) {
      if (typeof value !== "string" || value.length > length) throw new RangeError(`a text of at most ${length} characters is needed`);
      const bytes = new Uint8Array(length).fill(pad);
      [...value].forEach((character, n) => {
        const point = character.codePointAt(0) ?? 0;
        const high = CP1252_HIGH.indexOf(point);
        const byte = high >= 0 && point !== 0 ? 0x80 + high : point;
        const allowed = charset === "ascii" ? byte >= 0x20 && byte <= 0x7e : byte >= 0x20 && byte <= 0xff && codePoint(byte) === point;
        if (!allowed) throw new RangeError(`the character "${character}" cannot be stored`);
        bytes[n] = byte;
      });
      return bytes;
    },
  };
}

const isIndices = (value: unknown, count: number): readonly number[] => {
  if (!Array.isArray(value) || !value.every((n) => Number.isInteger(n) && n >= 0 && n < count)) throw new RangeError(`a list of indices below ${count} is needed`);
  return value as readonly number[];
};
/** A bit mask as the list of its set bits. */
export function indices(count: number): Scale<number, readonly number[]> {
  return {
    constraint: { kind: "indices", count, exclusivity: "free" },
    view: (raw) => (raw < 1 << count ? Array.from({ length: count }, (_, n) => n).filter((n) => (raw & (1 << n)) !== 0) : undefined),
    raw: (value) => isIndices(value, count).reduce((mask, n) => mask | (1 << n), 0),
  };
}
/** Exactly one of `count`, as a list of one. */
export function oneHot(count: number): Scale<number, readonly number[]> {
  return {
    constraint: { kind: "indices", count, exclusivity: "one-hot" },
    view: (raw) => (raw < count ? [raw] : undefined),
    raw(value) {
      const [only, ...more] = isIndices(value, count);
      if (only === undefined || more.length > 0) throw new RangeError("exactly one source is needed");
      return only;
    },
  };
}

// --- fields and tables ---------------------------------------------------------------------------

/**
 * `write`: with a request of its own. `operation`: only as part of a named operation or when a whole state is
 * restored. `whole-device`: only by rewriting everything, which the app does not do. `never`: the device alone
 * sets it.
 */
export type FieldAccess = "write" | "operation" | "whole-device" | "never";

export interface FieldSpec<S> {
  readonly access: FieldAccess;
  readonly constraint: Constraint;
  readonly view: (state: S) => Value | undefined;
  readonly set: (state: S, value: Value) => S;
}

export function field<S, R, V extends Value>(lens: Lens<S, R>, scale: Scale<R, V>, access: FieldAccess = "write"): FieldSpec<S> {
  return {
    access,
    constraint: scale.constraint,
    view: (state) => scale.view(lens.get(state)),
    // the scale refuses a value of the wrong type, as it does one off its range
    set: (state, value) => lens.set(state, scale.raw(value as V)),
  };
}

export type BlockTable<S> = Readonly<Record<string, Readonly<Record<string, FieldSpec<S>>>>>;

export function viewOf<S>(blocks: BlockTable<S>, state: S): CanonicalState {
  return Object.fromEntries(
    Object.entries(blocks).map(([path, fields]) => {
      const values: Record<string, Value> = {};
      for (const [name, spec] of Object.entries(fields)) {
        const value = spec.view(state);
        if (value !== undefined) values[name] = value;
      }
      return [path, values as BlockValues];
    }),
  );
}

/** One change on one block; refuses an unknown path or field, a value off the range, a field not writable. */
export function editOf<S>(blocks: BlockTable<S>, state: S, { path, values }: BlockChange): Result<S> {
  let next = state;
  for (const [name, value] of Object.entries(values)) {
    const spec = Object.hasOwn(blocks, path) && Object.hasOwn(blocks[path] ?? {}, name) ? blocks[path]?.[name] : undefined;
    if (spec === undefined) return fail("unknown-parameter", `${path}.${name} does not exist on this device`);
    if (spec.access !== "write") return fail("not-writable", `${path}.${name} cannot be written on its own`);
    try {
      next = spec.set(next, value);
    } catch (error) {
      if (error instanceof RangeError) return fail("field-out-of-range", `${path}.${name}: ${error.message}`);
      throw error;
    }
  }
  return ok(next);
}

/**
 * `target` laid over `state`, for an undo, a file or a re-read: every field a plan can reach, without any
 * coupling. A field no plan reaches keeps `state`'s value.
 */
export function restoreOf<S>(blocks: BlockTable<S>, state: S, target: CanonicalState): Result<S> {
  let next = state;
  for (const [path, values] of Object.entries(target)) {
    for (const [name, value] of Object.entries(values)) {
      const spec = Object.hasOwn(blocks, path) && Object.hasOwn(blocks[path] ?? {}, name) ? blocks[path]?.[name] : undefined;
      if (spec === undefined) return fail("unknown-parameter", `${path}.${name} does not exist on this device`);
      if (spec.access !== "write" && spec.access !== "operation") continue;
      try {
        next = spec.set(next, value);
      } catch (error) {
        if (error instanceof RangeError) return fail("field-out-of-range", `${path}.${name}: ${error.message}`);
        throw error;
      }
    }
  }
  return ok(next);
}
