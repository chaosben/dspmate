/**
 * PHONIC i2600 protocol decoder — frames ⇄ canonical values.
 *
 * Pure and synchronous: no transport, no promises, no Svelte. The evidence behind every
 * statement is in protocol/; each module names the document and the capture it
 * rests on.
 *
 * The device's state (`state.ts`), the raw requests (`requests.ts`), what a request does to the state
 * (`apply.ts`), which requests turn one state into another (`plan.ts`) and the canonical blocks
 * (`blocks.ts`) make up the driver (`driver.ts`). The
 * physical-value encoders in `commands.ts` and the transaction decoder serve the author's analysis tools.
 */

export * from "./frame.ts";
export * from "./commands.ts";
export * from "./meter.ts";
export * from "./transaction.ts";
export * from "./memory-map.ts";
export * from "./scaling.ts";
export * from "./state.ts";
export { applyRequest, applyToSlots, type SlotBank } from "./apply.ts";
export {
  LAYOUTS, WRITE_MAX_COUNT, decodeRequest, encodeRequest,
  type Request, type RequestKind,
} from "./requests.ts";
export { i2600Driver, type Answer } from "./driver.ts";
export { SCALES } from "./blocks.ts";
