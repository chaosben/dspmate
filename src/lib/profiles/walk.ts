/** Every block path a profile describes, with what it says about it. */

import type { BlockTypeId, Constraint } from "../catalogue/index.ts";
import type { BlockInstance, DeviceProfile, Slot, Sourced } from "./types.ts";

export interface DescribedBlock {
  readonly path: string;
  readonly type: BlockTypeId;
  readonly fields: Readonly<Record<string, Constraint>>;
  readonly evidence: Sourced;
}

function fromBlock(prefix: string, block: BlockInstance): DescribedBlock[] {
  const path = `${prefix}.${block.id}`;
  const own: DescribedBlock = { path, type: block.type, fields: block.fields as Record<string, Constraint>, evidence: block.evidence };
  const { items } = block;
  const below = items === undefined ? [] : Array.from({ length: items.count }, (_, n): DescribedBlock =>
    ({ path: `${path}.${n}`, type: items.type, fields: items.fields as Record<string, Constraint>, evidence: items.evidence }));
  return [...(Object.keys(block.fields).length > 0 ? [own] : []), ...below];
}

const fromSlot = (prefix: string, slot: Slot): DescribedBlock[] =>
  slot.kind === "block"
    ? fromBlock(prefix, slot)
    : [slot.block, ...slot.members.flatMap((member) => member.blocks)].flatMap((block) => fromBlock(prefix, block));

/** A block two members of a group share appears once, with the fields of both. */
export function describedBlocks({ topology }: DeviceProfile): DescribedBlock[] {
  const all = [
    ...topology.inputs.flatMap((strip, n) => strip.chain.flatMap((slot) => fromSlot(`in.${n}`, slot))),
    ...topology.outputs.map((_, n): DescribedBlock => ({ path: `matrix.${n}`, type: "matrixRow", fields: topology.routing.fields as Record<string, Constraint>, evidence: topology.routing.evidence })),
    ...topology.outputs.flatMap((strip, n) => strip.chain.flatMap((slot) => fromSlot(`out.${n}`, slot))),
    ...topology.system.flatMap((slot) => fromSlot("system", slot)),
  ];
  const merged = new Map<string, DescribedBlock>();
  for (const block of all) {
    const known = merged.get(block.path);
    merged.set(block.path, known === undefined ? block : { ...known, fields: { ...known.fields, ...block.fields } });
  }
  return [...merged.values()];
}
