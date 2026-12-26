/**
 * The acceptance run at a real unit: sets every writable field to its ends, its middle and every named
 * value, reads the unit back after each round and compares, then restores what was there before.
 *
 * It uses the session like a user would, so it checks the whole way down to the device. What it cannot judge
 * is whether the original tool shows the same values; that is compared by hand.
 */

import {
  BLOCK_TYPES, differences, isNumeric, nearest, valueAt,
  type BlockChange, type BlockValues, type CanonicalState, type Constraint, type NumericConstraint, type Value,
} from "../catalogue/index.ts";
import type { Operation } from "../protocol/driver.ts";
import type { DeviceProfile } from "../profiles/types.ts";
import { describedBlocks } from "../profiles/walk.ts";
import type { DeviceSession, Outcome } from "./device-session.ts";

export interface Deviation {
  readonly path: string;
  readonly field: string;
  readonly wanted: Value | undefined;
  readonly found: Value | undefined;
}
export interface StepResult {
  /** `round 3`, `link output 0+1`, `restore`, … */
  readonly name: string;
  readonly fields: number;
  readonly ms: number;
  readonly deviations: readonly Deviation[];
  /** The session refused or gave up; the deviations then say little. */
  readonly problem?: string;
}
export interface Acceptance {
  readonly steps: readonly StepResult[];
  /** Whether the unit holds at the end what it held at the start. */
  readonly restored: boolean;
  readonly stopped: boolean;
}

export interface AcceptanceRequest {
  readonly session: DeviceSession;
  /** Closes the session and opens a new one, which reads everything from the unit. */
  readonly reopen: () => Promise<DeviceSession>;
  readonly signal: AbortSignal;
  readonly onStep: (step: StepResult, done: number, total: number) => void;
}

/** Ends and middle first, then spread over the range. */
const position = (round: number): number => [0, 1, 0.5][round] ?? (round * 0.618) % 1;

function valueFor(constraint: Constraint, round: number, index: number): Value {
  if (isNumeric(constraint)) return valueAt(constraint, position(round));
  switch (constraint.kind) {
    case "enum": return constraint.values[(round + index) % constraint.values.length] ?? "";
    case "boolean": return (round + index) % 2 === 0;
    case "text": return `Rd${round + 1} ${index}`.slice(0, constraint.maxLength);
    case "indices": return constraint.exclusivity === "one-hot" ? [(round + index) % constraint.count] : Array.from({ length: constraint.count }, (_, n) => n).filter((n) => (((round + index) >> n) & 1) === 1);
    case "each": return Array.from({ length: constraint.count }, (_, n) => Number(valueFor(constraint.of, round + n, index)));
  }
}

/** The original tool never sends thresholds in another order, so neither does this run. */
function inToolOrder(values: Record<string, Value>, fields: Readonly<Record<string, Constraint>>): void {
  const names = ["expThreshold", "holdThreshold", "cmpThreshold"];
  const at = (name: string): number => values[name] as number;
  const put = (name: string, value: number): void => void (values[name] = nearest(fields[name] as NumericConstraint, value));
  for (const n of [1, 2]) put(names[n]!, Math.max(at(names[n]!), at(names[n - 1]!) + 1));
  for (const n of [1, 0]) put(names[n]!, Math.min(at(names[n]!), at(names[n + 1]!) - 1));
}

interface Writable {
  readonly path: string;
  readonly type: keyof typeof BLOCK_TYPES;
  readonly fields: Readonly<Record<string, Constraint>>;
}

function writableBlocks(profile: DeviceProfile, coverage: DeviceSession["coverage"]): Writable[] {
  // a mode that couples strips would make every other value of the round follow its partner
  const coupling = new Set(profile.links.flatMap(({ membership }) => (membership.kind === "modeSelected" ? [`${membership.path}.${membership.field}`] : [])));
  return describedBlocks(profile).flatMap(({ path, type, fields }) => {
    const kept = Object.entries(fields).filter(([field]) => coverage[path]?.[field] === "write" && !coupling.has(`${path}.${field}`));
    return kept.length === 0 ? [] : [{ path, type, fields: Object.fromEntries(kept) }];
  });
}

export function roundOf(blocks: readonly Writable[], round: number): BlockChange[] {
  return blocks.map(({ path, type, fields }, index) => {
    const values: Record<string, Value> = {};
    for (const [field, constraint] of Object.entries(fields)) values[field] = valueFor(constraint, round, index);
    if (type === "agc") inToolOrder(values, fields);
    return { path, values };
  });
}

/** Enough rounds for every named value of every field, at least the two ends and the middle. */
const roundsFor = (blocks: readonly Writable[]): number =>
  Math.max(3, ...blocks.flatMap(({ fields }) => Object.values(fields).map((constraint) => (constraint.kind === "enum" ? constraint.values.length : 0))));

const count = (changes: readonly BlockChange[]): number => changes.reduce((sum, { values }) => sum + Object.keys(values).length, 0);

export function deviations(wanted: CanonicalState, found: CanonicalState): Deviation[] {
  const seen = new Map<string, Deviation>();
  const note = (path: string, values: BlockValues): void => {
    for (const field of Object.keys(values)) seen.set(`${path}.${field}`, { path, field, wanted: wanted[path]?.[field], found: found[path]?.[field] });
  };
  // both ways round: a field missing on one side is a deviation too
  for (const { path, values } of [...differences(wanted, found), ...differences(found, wanted)]) note(path, values);
  return [...seen.values()];
}

/** Resolves when nothing is on its way any more; rejects when the link is gone. */
export function settled(session: DeviceSession): Promise<void> {
  return new Promise((resolve, reject) => {
    let stop = (): void => {};
    const check = (): boolean => {
      if (session.status === "lost" || session.status === "closed") reject(new Error("the connection was lost"));
      else if (session.pending || session.status === "busy") return false;
      else resolve();
      stop();
      return true;
    };
    if (!check()) stop = session.subscribe(check);
  });
}

export async function runAcceptance({ session: first, reopen, signal, onStep }: AcceptanceRequest): Promise<Acceptance> {
  let session = first;
  const { profile } = session;
  await settled(session);
  const start = structuredClone(session.view) as CanonicalState;
  const blocks = writableBlocks(profile, session.coverage);
  const rounds = roundsFor(blocks);
  const couplings = profile.links;
  const total = rounds + couplings.length + 2;
  const steps: StepResult[] = [];
  const finish = (step: StepResult): void => {
    steps.push(step);
    onStep(step, steps.length, total);
  };

  /** Does `act`, reads the unit again and compares it with what the session holds to be there. */
  const step = async (name: string, fields: number, act: () => Outcome | Promise<Outcome>, wanted?: CanonicalState): Promise<void> => {
    const began = Date.now();
    const outcome = await act();
    await settled(session);
    const { notice } = session;
    const expected = wanted ?? (structuredClone(session.view) as CanonicalState);
    session.refresh();
    await settled(session);
    const problem = outcome.ok ? notice?.message : outcome.error.message;
    finish({ name, fields, ms: Date.now() - began, deviations: deviations(expected, session.view), ...(problem === undefined ? {} : { problem }) });
  };

  for (let round = 0; round < rounds && !signal.aborted; round += 1) {
    const changes = roundOf(blocks, round);
    await step(`round ${round + 1}`, count(changes), () => session.change(changes));
  }
  for (const { side, membership } of couplings) {
    if (signal.aborted) break;
    if (membership.kind === "modeSelected") {
      await step(`couple ${side}s`, 1, () => session.change([{ path: membership.path, values: { [membership.field]: membership.value } }]));
      continue;
    }
    const indices = [0, 1];
    const link = { side, indices } satisfies Omit<Extract<Operation, { kind: "link" }>, "kind">;
    const leader = `${side === "input" ? "in" : "out"}.0.gain`;
    await step(`couple ${side}s`, 1, async () => {
      const linked = await session.operate({ kind: "link", ...link });
      if (!linked.ok) return linked;
      const moved = session.change([{ path: leader, values: { gain: -6 } }]);
      await settled(session);
      return moved;
    });
    const unlinked = await session.operate({ kind: "unlink", ...link });
    if (!unlinked.ok) finish({ name: `uncouple ${side}s`, fields: 0, ms: 0, deviations: [], problem: unlinked.error.message });
  }

  await step("restore", count(differences(session.view, start)), () => session.restore(start), start);
  // the proof comes from a connection that knows nothing of this run
  const began = Date.now();
  session = await reopen();
  const left = deviations(start, session.view);
  finish({ name: "reconnect", fields: 0, ms: Date.now() - began, deviations: left });
  return { steps, restored: left.length === 0, stopped: signal.aborted };
}
