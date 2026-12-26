/**
 * The protocol layer: frames ⇄ canonical values, scaling, checksums.
 *
 * This is the single decoding implementation for the project. The author's analysis tools import
 * it from here, so **nothing in here may use a Node API**: no `node:*` import, no `Buffer`, `Uint8Array`
 * only.
 *
 * Device-independent pieces live here; everything else sits in a per-device directory. What two
 * devices substantiate is lifted out of them.
 */

export * from "./result.ts";
export * from "./hex.ts";
export * from "./driver.ts";
