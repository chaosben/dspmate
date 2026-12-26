/**
 * Raw ⇄ physical scaling shapes shared by every device's protocol module.
 *
 * Only the *shapes* and their arithmetic live here; every constant — a factor, an offset, a table —
 * is a device fact and stays in that device's own `scaling.ts`. Lifted out of the i2600 module on
 * 2026-10-01, when the t.racks DSP 206 became the second user.
 */

/** An affine raw ⇄ physical law, `raw = physical · factor + offset`, valid on `[rawMin, rawMax]`. */
export interface AffineScaling {
  readonly factor: number;
  readonly offset: number;
  readonly rawMin: number;
  readonly rawMax: number;
  /** Quantization in physical units — the smallest step the device actually takes. */
  readonly step: number;
  readonly unit: ScalingUnit;
}

/**
 * Physical units a law can produce. Raw counts are never one of them.
 *
 * `"index"` is the odd one and is not a unit in the physical sense: it marks a dimensionless setting
 * the tool numbers from 1 while the wire counts from 0. The feedback eliminator's four sensitivity
 * presets are the only such parameter so far, and they are an affine law rather than a raw byte
 * precisely because that off-by-one has to live somewhere a round-trip test can check it
 * (2026-09-08_47, `_48`, `_49`).
 */
export type ScalingUnit = "dB" | "dBu" | "Hz" | "Q" | "ms" | "s" | "%" | "ratio" | "index";

/**
 * A non-uniform ladder: the list of values the device actually takes, indexed by its raw byte.
 *
 * The table **is** the constraint and the scaling at once. The legal value set is
 * `values`, the raw value is the index, and neither is written down a second time anywhere.
 */
export interface TableScaling {
  readonly values: readonly number[];
  readonly unit: ScalingUnit;
}

/** Raw index → physical value. `undefined` outside the table; a table has no values beyond its rows. */
export function rawToTableValue(table: TableScaling, raw: number): number | undefined {
  return table.values[raw];
}

/** Physical value → raw index. Refuses anything not on the ladder, for the reason `physicalToRaw` does. */
export function tableValueToRaw(table: TableScaling, physical: number): number {
  const raw = table.values.indexOf(physical);
  if (raw < 0) {
    throw new RangeError(
      `${physical} ${table.unit} is not a value this device takes ` +
        `(${table.values.length} rows, ${table.values[0]}…${table.values[table.values.length - 1]})`,
    );
  }
  return raw;
}

/** Physical range implied by the raw range. Derived, never stated twice. */
export function physicalRange(scaling: AffineScaling): { readonly min: number; readonly max: number } {
  return { min: rawToPhysical(scaling, scaling.rawMin), max: rawToPhysical(scaling, scaling.rawMax) };
}

export function rawToPhysical(scaling: AffineScaling, raw: number): number {
  return (raw - scaling.offset) / scaling.factor;
}

/**
 * Physical → raw, quantized to the device's step and rejected outside its range.
 *
 * It refuses rather than clamping: a silently clamped value is a value the caller believes it set
 * and the device did not. A value beyond the documented range is therefore an error.
 */
export function physicalToRaw(scaling: AffineScaling, physical: number): number {
  const raw = Math.round(physical * scaling.factor + scaling.offset);
  if (raw < scaling.rawMin || raw > scaling.rawMax) {
    const range = physicalRange(scaling);
    throw new RangeError(
      `${physical} ${scaling.unit} is outside ${range.min}…${range.max} ${scaling.unit} ` +
        `(raw ${raw}, valid ${scaling.rawMin}…${scaling.rawMax})`,
    );
  }
  return raw;
}

/** Whether a physical value sits exactly on the device's quantization grid. */
export function isQuantized(scaling: AffineScaling, physical: number): boolean {
  return Math.abs(physical * scaling.factor - Math.round(physical * scaling.factor)) < 1e-9;
}
