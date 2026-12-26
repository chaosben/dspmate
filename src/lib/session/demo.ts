/**
 * The demo mode: a device that exists only in the browser. It takes the real driver for everything about
 * values — topology, limits, coupling — and replaces the wire with one that carries nothing but numbered
 * tickets, so no protocol knowledge is needed here and no captured data is shipped.
 */

import {
  differences, highest, isNumeric, lowest, nearest, valueAt,
  type BlockTypeId, type CanonicalState, type Constraint, type Value,
} from "../catalogue/index.ts";
import type { AnyDriver, LockState, MeterReading, Operation, PresetEntry } from "../protocol/driver.ts";
import { fail, ok } from "../protocol/result.ts";
import type { DeviceProfile } from "../profiles/types.ts";
import { describedBlocks } from "../profiles/walk.ts";
import type { Link } from "../transport/link.ts";

type Request =
  | { readonly kind: "read" | "poll" | "goodbye" }
  | { readonly kind: "write"; readonly state: unknown }
  | { readonly kind: "operate"; readonly operation: Operation };

const ANSWER_MS = 15;
/** `packet` may be asked for the same request twice, but only the last few can still be sent. */
const TICKETS = 16;

/** What outlasts a demo session, as a unit's own memory would. */
export interface DemoLock {
  password: string;
  unit: boolean;
  panel: boolean;
}
export const demoLock = (profile: DeviceProfile): DemoLock => ({ password: profile.unlock?.factoryPassword ?? "", unit: false, panel: false });

export function demoDevice(profile: DeviceProfile, real: AnyDriver, lock: DemoLock = demoLock(profile)): { readonly driver: AnyDriver; readonly link: Link } {
  let state = startState(profile, real);
  let loaded = 1;
  const slots = new Map<number, { readonly state: unknown; readonly name: string }>([[1, { state, name: "Demo" }]]);
  const entry = (slot: number): PresetEntry => {
    if (profile.presets.slots[slot]?.kind === "factory") return { empty: false };
    const stored = slots.get(slot);
    return stored === undefined ? { empty: true } : { empty: false, name: stored.name };
  };

  function operate(operation: Operation): void {
    if (operation.kind === "lockPanel") lock.panel = operation.on;
    else if (operation.kind === "unlockUnit") lock.unit = false;
    else if (operation.kind === "lockUnit") Object.assign(lock, { password: operation.password, unit: true });
    if (operation.kind === "store" || operation.kind === "recall") loaded = operation.slot;
    if (operation.kind === "store") slots.set(operation.slot, { state, name: operation.name });
    else if (operation.kind === "recall") state = slots.get(operation.slot)?.state ?? startState(profile, real);
    else {
      const plan = real.operation(state, operation);
      if (plan.ok) for (const request of plan.value.requests) state = real.predict(state, request) ?? state;
    }
  }

  const tickets = new Map<number, Request>();
  let next = 0;
  let onData: (chunk: Uint8Array) => void = () => {};
  let open = true;
  const ticket = (request: unknown): Uint8Array => {
    next += 1;
    tickets.set(next, request as Request);
    tickets.delete(next - TICKETS);
    return new Uint8Array(Uint32Array.of(next).buffer);
  };

  const lockSaid = (): { lock?: LockState } => (real.lockState === undefined ? {} : { lock: { panel: lock.panel, unit: lock.unit } });

  const driver: AnyDriver = {
    ...real,
    encode: ticket,
    packet: ticket,
    framer: () => (chunk) => ({ frames: [chunk], errors: [] }),
    answered: () => true,
    answer: (request) => ok((request as Request).kind === "poll" ? levels(profile, real.view(state)) : state),
    *open({ password }) {
      const known = profile.identity.selfReport?.tested[0];
      const identity = known === undefined ? {} : { identity: known };
      if (!lock.unit) return ok({ access: "open", ...identity, ...lockSaid() });
      if (password !== lock.password) return ok({ access: password === undefined ? "locked" : "rejected", ...identity });
      // a unit that checks the password itself stays unlocked until it is switched on again
      if (profile.unlock?.checkedBy === "unit") lock.unit = false;
      return ok({ access: "open", ...identity, ...lockSaid() });
    },
    ...(real.lockState === undefined ? {} : {
      *lockState() {
        yield { kind: "read" };
        return ok({ panel: lock.panel, unit: lock.unit });
      },
    }),
    *load() {
      return ok({ state: yield { kind: "read" }, presets: profile.presets.slots.map((_, slot) => entry(slot)), slot: loaded });
    },
    *read() {
      return ok(yield { kind: "read" });
    },
    *preset(slot) {
      return ok(entry(slot));
    },
    goodbye: { kind: "goodbye" },
    meterRequests: [{ kind: "poll" }],
    meters: (answer) => answer as MeterReading,
    presetName: () => slots.get(loaded)?.name ?? "",
    predict: (_before, request) => {
      const known = request as Request;
      return known.kind === "write" ? known.state : undefined;
    },
    plan(before, after) {
      const changed = differences(real.view(before), real.view(after)).length > 0;
      return ok({ requests: changed ? [{ kind: "write", state: after }] : [], complete: true, firstStep: changed ? 1 : 0 });
    },
    operation(before, operation) {
      if (operation.kind === "recall" && entry(operation.slot).empty) return fail("field-out-of-range", "the slot is empty");
      const planned = real.operation(before, operation);
      return planned.ok ? ok({ requests: [{ kind: "operate", operation }], complete: false, firstStep: 1 }) : planned;
    },
  };

  const link: Link = {
    details: { transport: "demo" },
    async send(bytes) {
      const [number = 0] = new Uint32Array(bytes.slice().buffer);
      const request = tickets.get(number);
      if (request?.kind === "write") state = request.state;
      if (request?.kind === "operate") operate(request.operation);
      setTimeout(() => void (open && onData(bytes)), ANSWER_MS);
    },
    onData: (listener) => void (onData = listener),
    onLost: () => {},
    async close() {
      open = false;
    },
  };
  return { driver, link };
}

/** An invented programme's level on an input at a moment, in dB around its middle. Each input has its own rhythm. */
export const demoProgramme = (input: number, seconds: number): number => 5 * Math.sin(seconds * (2.1 + 0.8 * input) + input) + 4 * Math.sin(seconds * (5.3 - 1.7 * input) + 2 * input);

/** Invented levels that follow the faders, mutes and routing, so the overview has something to show. */
function levels(profile: DeviceProfile, view: CanonicalState): MeterReading {
  const { scale, limiting, clipping } = profile.meters;
  const { inputs, outputs, routing } = profile.topology;
  const now = Date.now() / 1000;
  const number = (path: string, field: string): number => {
    const value = view[path]?.[field];
    return typeof value === "number" ? value : 0;
  };
  const heard = (strip: string, level: number | null): number | null => (level === null || view[`${strip}.mute`]?.["muted"] === true ? null : level + number(`${strip}.gain`, "gain"));
  const played = inputs.map((_, n) => heard(`in.${n}`, scale.max - 24 + demoProgramme(n, now) + 3 * Math.random()));
  const loudest = (entries: readonly (number | null)[]): number | null => entries.reduce((a, b) => (a === null ? b : b === null ? a : Math.max(a, b)), null);
  const sent = outputs.map((_, k) => {
    const chosen = view[`matrix.${k}`]?.["sources"];
    const strips = (Array.isArray(chosen) ? chosen : []).flatMap((source: number) => {
      const from = routing.sources[source];
      return from === undefined ? [] : from.kind === "strip" ? [from.input] : from.of;
    });
    return heard(`out.${k}`, loudest(strips.map((input) => played[input] ?? null)));
  });
  const all = [...played, ...sent];
  const above = (levels: readonly (number | null)[], limit: number): boolean[] => levels.map((level) => level !== null && level > limit);
  return { first: 0, levels: all, ...(limiting === "none" ? {} : { limiting: above(sent, scale.max - 8) }), ...(clipping ? { clipping: above(all, scale.max) } : {}) };
}

/** Plausible settings within the profile's limits — invented, not any unit's factory state. */
function startState(profile: DeviceProfile, driver: AnyDriver): unknown {
  const target: Record<string, Record<string, Value>> = {};
  for (const { path, type, fields } of describedBlocks(profile)) {
    const index = Number(path.split(".").at(-1));
    const block: Record<string, Value> = {};
    for (const [name, constraint] of Object.entries(fields)) {
      if (driver.coverage[path]?.[name] === "operation") continue;
      block[name] = defaultOf(type, name, constraint, Number.isNaN(index) ? 0 : index, path);
    }
    target[path] = block;
  }
  const names = [...profile.topology.inputs.map((strip, n) => [`in.${n}.name`, strip.name] as const), ...profile.topology.outputs.map((strip, n) => [`out.${n}.name`, strip.name] as const)];
  for (const [path, name] of names) if (target[path] !== undefined) target[path] = { name };
  // a three-way system, so that the crossover and the curves show something
  for (const [path, slope, frequency] of [["out.0.lowPass", "linkwitz-riley-24", 100], ["out.1.lowPass", "linkwitz-riley-24", 100], ["out.2.highPass", "linkwitz-riley-24", 100], ["out.3.highPass", "linkwitz-riley-24", 100]] as const) {
    if (target[path] !== undefined) target[path] = { slope, frequency };
  }
  const { inputs } = profile.topology;
  inputs.forEach((_, n) => {
    for (const [band, frequency, gain] of [[1, 250, -3], [3, 2500, -4.5]] as const) {
      const path = `in.${n}.peq.${band}`;
      if (target[path] !== undefined) target[path] = { ...target[path], frequency, gain };
    }
    if (target[`in.${n}.eq`] !== undefined) target[`in.${n}.eq`] = { mode: "parametric", bypassed: false };
  });
  const state = driver.restore(driver.blank(), target);
  if (!state.ok) throw new Error(state.error.message);
  return state.value;
}

const BAND_CENTRES = [63, 250, 630, 2500, 4000, 6300, 10000, 12500, 16000];
const OUT_OF_THE_WAY: ReadonlySet<BlockTypeId> = new Set<BlockTypeId>(["noiseGate", "agc", "subHarmonics"]);

function defaultOf(type: BlockTypeId, field: string, constraint: Constraint, index: number, path: string): Value {
  switch (constraint.kind) {
    case "boolean": return field === "bypassed" && OUT_OF_THE_WAY.has(type);
    case "enum": return constraint.values[0] ?? "";
    case "text": return "";
    case "indices": return [index % constraint.count];
    case "each": return Array.from({ length: constraint.count }, () => 0);
    default: break;
  }
  if (!isNumeric(constraint)) return 0;
  const near = (value: number): number => nearest(constraint, value);
  if (field === "frequency") return type === "peqBand" ? near(BAND_CENTRES[index] ?? 1000) : path.includes("lowPass") ? highest(constraint) : type === "generator" ? near(1000) : lowest(constraint);
  if (field === "q") return near(1.4);
  if (field === "threshold") return type === "noiseGate" ? lowest(constraint) : highest(constraint);
  if (field === "expThreshold") return near(-50);
  if (field === "holdThreshold") return near(-30);
  if (field === "ratio" || field === "time" || field === "makeup") return lowest(constraint);
  return field === "gain" || field === "cmpThreshold" || field === "level" ? near(0) : valueAt(constraint, 0.3);
}
