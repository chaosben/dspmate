/**
 * Rules the original tool imposes and the device does not. The editors apply them while a control is
 * moved; a state that already breaks one is shown as it is and never corrected silently.
 */

import type { BlockValues } from "../catalogue/index.ts";

export type ToolRuleId = "agcThresholdOrder";

const ORDER = ["expThreshold", "holdThreshold", "cmpThreshold"] as const;
const STEP_DB = 1;

/** Holds `Exp Thr < Hold Thr < Cmp Thr`: the moved threshold stops one step inside its neighbour, which stays. */
export function clampAgcThreshold(values: BlockValues, moved: (typeof ORDER)[number], wanted: number): number {
  const n = ORDER.indexOf(moved);
  const bound = (name: string | undefined): number | undefined => {
    const value = name === undefined ? undefined : values[name];
    return typeof value === "number" ? value : undefined;
  };
  const below = bound(ORDER[n - 1]);
  const above = bound(ORDER[n + 1]);
  const raised = below === undefined ? wanted : Math.max(wanted, below + STEP_DB);
  return above === undefined ? raised : Math.min(raised, above - STEP_DB);
}

export function agcOrderHolds(values: BlockValues): boolean {
  const [exp, hold, cmp] = ORDER.map((name) => values[name]);
  return typeof exp !== "number" || typeof hold !== "number" || typeof cmp !== "number" || (exp < hold && hold < cmp);
}
