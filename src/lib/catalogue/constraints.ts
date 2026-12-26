/** What values a parameter takes on one device. */

/** A value whose meaning differs from its neighbours'. */
export interface Sentinel {
  readonly value: number;
  readonly meaning: "off" | "bypass" | "infinite";
}

interface NumericExtras {
  readonly sentinels?: readonly Sentinel[];
  /** Reference the manufacturer gives the unit, where it does. */
  readonly reference?: "dBu";
}

export type Constraint =
  | ({ readonly kind: "range"; readonly min: number; readonly max: number; readonly step: number } & NumericExtras)
  | ({ readonly kind: "table"; readonly values: readonly number[] } & NumericExtras)
  /** A subset of the catalogue's superset, in the device's order. */
  | { readonly kind: "enum"; readonly values: readonly string[] }
  | { readonly kind: "boolean" }
  | { readonly kind: "text"; readonly maxLength: number; readonly charset: "ascii" | "windows-1252" }
  /** Indices below `count`; `one-hot`: exactly one of them. */
  | { readonly kind: "indices"; readonly count: number; readonly exclusivity: "free" | "one-hot" }
  /** One value per source. */
  | { readonly kind: "each"; readonly count: number; readonly of: Constraint };
