/**
 * One open connection to a device, in canonical terms.
 *
 * It holds two states: `confirmed`, what the device is known to hold, and `target`, what the user wants. A
 * single loop sends the difference, one plan step at a time, and plans again after each — so of several edits
 * to the same block only the newest is sent, and nothing queues up behind a moving fader. Priorities, highest
 * first: a re-read that is due, urgent changes, other changes, a named operation, meters.
 *
 * After an error the device's state is unknown: the session is over and a new one reads it again.
 */

import { differences, type BlockChange, type BlockPath, type CanonicalState } from "../catalogue/index.ts";
import type { AnyDriver, Dialogue, Effect, LockState, Operation, PresetEntry } from "../protocol/driver.ts";
import type { ProtocolErrorCode } from "../protocol/result.ts";
import type { DeviceProfile } from "../profiles/types.ts";
import { settled, type Link } from "../transport/link.ts";
import { Exchange, ExchangeError, type LinkFailure } from "./exchange.ts";

export interface SessionError {
  readonly code:
    | ProtocolErrorCode
    | "busy"
    /** The block belongs to another owner, e.g. an assistant. */
    | "reserved"
    | "ended";
  readonly message: string;
}
export type Outcome = { readonly ok: true } | { readonly ok: false; readonly error: SessionError };
const DONE: Outcome = { ok: true };
const refuse = (code: SessionError["code"], message: string): Outcome => ({ ok: false, error: { code, message } });

/** Information only, never a reason not to write. `unreported`: the protocol has no version query. */
export type Firmware = "tested" | "untested" | "unreported";
export type SessionStatus = "ready" | "busy" | "lost" | "closed";
export type Owner = string;
export const USER: Owner = "user";

/** The preset loaded or stored last. `slot` is missing where the unit gives a name only and several slots carry it. */
export interface LoadedPreset {
  readonly slot?: number;
  readonly name: string;
  /** The working state has moved away from it since, or since the connection began. */
  readonly changed: boolean;
}

export interface MeterLevels {
  /** Inputs, then outputs; `undefined` until first read, `null` = no signal. */
  readonly levels: readonly (number | null | undefined)[];
  readonly limiting: readonly boolean[];
  /** Inputs, then outputs; empty where the unit does not report it. */
  readonly clipping: readonly boolean[];
}

export interface ChangeOptions {
  readonly owner?: Owner;
  /** Goes out ahead of everything else, e.g. pulling a level down. */
  readonly urgent?: boolean;
  /** Edits with the same token are one undo step: a fader from grab to release. */
  readonly gesture?: string;
}

interface HistoryEntry {
  readonly before: CanonicalState;
  readonly after: CanonicalState;
  readonly gesture: string | undefined;
}

export interface OpenRequest {
  readonly profile: DeviceProfile;
  readonly driver: AnyDriver;
  readonly link: Link;
  readonly password?: string;
  /** Answers received so far while connecting. */
  readonly onProgress?: (answers: number) => void;
}
export type OpenResult =
  | { readonly kind: "open"; readonly session: DeviceSession }
  /** The link is closed again. `foreign`: another model answered. */
  | { readonly kind: "refused"; readonly reason: "locked" | "rejected" | "expired" | "foreign"; readonly identity?: string };

const HISTORY_LIMIT = 200;
/** Meters yield to writes, but not for longer than this. */
const METER_PATIENCE_MS = 1000;

const partial = (changes: readonly BlockChange[]): CanonicalState => Object.fromEntries(changes.map(({ path, values }) => [path, values]));

/** Requests, answers and conversations of one driver over one link. */
/** Longer than a transport needs for its own steps. */
const CLOSE_PATIENCE_MS = 5000;

class Wire {
  readonly #driver: AnyDriver;
  readonly #link: Link;
  readonly #exchange: Exchange<unknown>;
  readonly #timeoutMs: number;
  readonly #restMs: number;
  onAnswer: () => void = () => {};

  constructor(driver: AnyDriver, link: Link, { answerTimeoutMs, restAfterGoodbyeMs = 0 }: DeviceProfile["timing"]) {
    this.#driver = driver;
    this.#link = link;
    this.#timeoutMs = answerTimeoutMs;
    this.#restMs = restAfterGoodbyeMs;
    this.#exchange = new Exchange(link, driver.framer());
  }

  /** Throws when the link has failed, also while nothing was being asked. */
  check(): void {
    if (this.#exchange.failure !== undefined) throw new ExchangeError(this.#exchange.failure);
  }
  onFailure(listener: () => void): void {
    this.#exchange.onFailure = listener;
  }

  async ask(request: unknown): Promise<unknown> {
    const frame = await this.#exchange.request(this.#driver.packet(request), this.#timeoutMs);
    const answer = this.#driver.answer(request, frame);
    if (!answer.ok) throw new ExchangeError({ kind: "protocol", error: answer.error });
    this.onAnswer();
    return answer.value;
  }

  async converse<T>(dialogue: Dialogue<unknown, unknown, T>): Promise<T> {
    let step = dialogue.next();
    while (!step.done) step = dialogue.next(await this.ask(step.value));
    if (!step.value.ok) throw new ExchangeError({ kind: "protocol", error: step.value.error });
    return step.value.value;
  }

  /** Says goodbye and closes. On a dead link there is nobody to tell. */
  async end(orderly: boolean): Promise<void> {
    const { goodbye } = this.#driver;
    // the link is closed either way, and nothing here may hold up a reconnect
    if (orderly && this.#driver.answered(goodbye)) await settled(this.ask(goodbye), this.#timeoutMs);
    else if (this.#exchange.failure?.kind !== "lost") await settled(this.#exchange.sendOnly(this.#driver.packet(goodbye)), this.#timeoutMs);
    await settled(this.#link.close(), CLOSE_PATIENCE_MS);
  }

  /** After `end`: whoever waits for this may connect again. A unit that is gone needs none. */
  async rest(): Promise<void> {
    if (this.#restMs > 0 && this.#exchange.failure?.kind !== "lost") await new Promise((rested) => setTimeout(rested, this.#restMs));
  }
}

export async function openSession({ profile, driver, link, password, onProgress }: OpenRequest): Promise<OpenResult> {
  const wire = new Wire(driver, link, profile.timing);
  const report = profile.identity.selfReport;
  let answers = 0;
  wire.onAnswer = () => onProgress?.((answers += 1));
  try {
    const accepts = (identity: string): boolean => report === undefined || identity.startsWith(report.prefix);
    const { access, identity, lock } = await wire.converse(driver.open(password === undefined ? { accepts } : { accepts, password }));
    if (access !== "open") {
      await wire.end(true);
      await wire.rest();
      return { kind: "refused", reason: access, ...(identity === undefined ? {} : { identity }) };
    }
    const { state, presets, slot } = await wire.converse(driver.load());
    wire.onAnswer = () => {};
    const firmware: Firmware = report === undefined || identity === undefined ? "unreported" : report.tested.includes(identity) ? "tested" : "untested";
    return { kind: "open", session: new DeviceSession(profile, driver, wire, state, presets, identity, firmware, slot, lock) };
  } catch (error) {
    await wire.end(false);
    await wire.rest();
    throw error;
  }
}

export class DeviceSession {
  readonly profile: DeviceProfile;
  /** What the unit reports itself as, if it does. */
  readonly identity: string | undefined;
  readonly firmware: Firmware;
  readonly #driver: AnyDriver;
  readonly #wire: Wire;

  #confirmed: unknown;
  #target: unknown;
  /** Something may differ between the two; settled by an empty plan. */
  #dirty = false;
  #urgent: BlockChange[] = [];
  #operation: { readonly operation: Operation; readonly settle: (outcome: Outcome) => void } | undefined;
  /** The last request's effect is not known; the target stays. */
  #reread = false;
  /** The user wants the device's state, whatever the target is. */
  #refresh = false;
  /** Requests of unknown effect sent since the last edit: one that comes up again did not do its work. */
  readonly #unsettled = new Set<string>();

  #status: SessionStatus = "ready";
  #failure: LinkFailure | undefined;
  #notice: SessionError | undefined;
  #presets: readonly PresetEntry[];
  #lock: LockState | undefined;
  /** `view` is the state the preset had when it was loaded, or when the connection began. */
  #loaded: { readonly slot: number | undefined; readonly name: string; readonly view: CanonicalState };
  #compared: { readonly of: unknown; readonly view: CanonicalState; readonly result: LoadedPreset } | undefined;
  #undo: HistoryEntry[] = [];
  #redo: HistoryEntry[] = [];
  readonly #owners = new Map<BlockPath, Owner>();
  #view: { readonly state: unknown; readonly view: CanonicalState } | undefined;

  #metering = false;
  #meterTurn = 0;
  #meterDue = 0;
  #meters: MeterLevels;

  readonly #listeners = new Set<() => void>();
  #wakeUp: () => void = () => {};
  #closing = false;
  readonly #loop: Promise<void>;

  constructor(profile: DeviceProfile, driver: AnyDriver, wire: Wire, state: unknown, presets: readonly PresetEntry[], identity: string | undefined, firmware: Firmware, slot: number | undefined, lock: LockState | undefined) {
    this.profile = profile;
    this.identity = identity;
    this.firmware = firmware;
    this.#driver = driver;
    this.#wire = wire;
    this.#confirmed = state;
    this.#target = state;
    this.#presets = presets;
    this.#lock = lock;
    this.#loaded = this.#presetIn(state, slot);
    this.#meters = { levels: profile.meters.channels.map(() => undefined), limiting: [], clipping: [] };
    wire.onFailure(() => this.#wakeUp());
    this.#loop = this.#run();
  }

  // --- what the outside sees ----------------------------------------------------------------------

  get status(): SessionStatus { return this.#status; }
  /** Why the session was lost. */
  get failure(): LinkFailure | undefined { return this.#failure; }
  /** The last change the device did not take. */
  get notice(): SessionError | undefined { return this.#notice; }
  /** The state the user asked for; `pending` until the device holds it. */
  get view(): CanonicalState {
    if (this.#view?.state !== this.#target) this.#view = { state: this.#target, view: this.#driver.view(this.#target) };
    return this.#view?.view ?? {};
  }
  get pending(): boolean { return this.#dirty || this.#urgent.length > 0 || this.#reread; }
  /** `undefined` where the unit does not say. */
  get lock(): LockState | undefined { return this.#lock; }
  get presets(): readonly PresetEntry[] { return this.#presets; }
  get loaded(): LoadedPreset | undefined {
    const { slot, name, view } = this.#loaded;
    // asked for with every meter reading, but it changes with the state only
    if (this.#compared?.of === this.#loaded && this.#compared.view === this.view) return this.#compared.result;
    if (slot === undefined && name === "") return undefined;
    const outside = new Set(this.profile.presets.outside);
    const changed = differences(view, this.view).some(({ path }) => !outside.has(path));
    const result = { name, changed, ...(slot === undefined ? {} : { slot }) };
    this.#compared = { of: this.#loaded, view: this.view, result };
    return result;
  }
  get meters(): MeterLevels { return this.#meters; }
  get canUndo(): boolean { return this.#undo.length > 0; }
  get canRedo(): boolean { return this.#redo.length > 0; }

  subscribe(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => void this.#listeners.delete(listener);
  }

  /** What the app can do with each field. */
  get coverage(): AnyDriver["coverage"] { return this.#driver.coverage; }

  // --- edits --------------------------------------------------------------------------------------

  /** What these edits discard besides their targets; the UI confirms a non-empty list. */
  effectsOfChange(changes: readonly BlockChange[]): readonly Effect[] {
    const next = this.#edited(this.#target, changes);
    return next.ok ? this.#driver.effectsOfChange(this.#target, next.value) : [];
  }
  effectsOfOperation(operation: Operation): readonly Effect[] {
    return this.#driver.effectsOfOperation(this.#target, operation);
  }

  /** All of them or none, as one undo step. */
  change(changes: readonly BlockChange[], { owner = USER, urgent = false, gesture }: ChangeOptions = {}): Outcome {
    const closed = this.#closedFor();
    if (closed !== undefined) return closed;
    const next = this.#edited(this.#target, changes);
    if (!next.ok) return next;
    const outcome = this.#aim(next.value, owner, gesture);
    if (outcome.ok && urgent) this.#urgent.push(...changes);
    this.#wakeUp();
    return outcome;
  }

  /** What `restore` would change, or why it would not. */
  preview(state: CanonicalState): { readonly ok: true; readonly changes: readonly BlockChange[] } | { readonly ok: false; readonly error: SessionError } {
    const next = this.#driver.restore(this.#target, state);
    return next.ok ? { ok: true, changes: differences(this.view, this.#driver.view(next.value)) } : next;
  }

  /** Lays a saved state over the current one: a file, or an assistant's way back. */
  restore(state: CanonicalState, owner: Owner = USER): Outcome {
    const closed = this.#closedFor();
    if (closed !== undefined) return closed;
    const next = this.#driver.restore(this.#target, state);
    return next.ok ? this.#aim(next.value, owner, undefined) : next;
  }

  undo(): Outcome { return this.#travel(this.#undo, this.#redo, "before"); }
  redo(): Outcome { return this.#travel(this.#redo, this.#undo, "after"); }

  /** Runs once every edit made before it has reached the device. No edits are taken meanwhile. */
  operate(operation: Operation): Promise<Outcome> {
    const closed = this.#closedFor();
    if (closed !== undefined) return Promise.resolve(closed);
    const planned = this.#driver.operation(this.#target, operation);
    if (!planned.ok) return Promise.resolve(planned);
    if (operation.kind !== "store" && this.#owners.size > 0) return Promise.resolve(refuse("reserved", "some blocks are reserved"));
    this.#status = "busy";
    return new Promise((settle) => {
      this.#operation = { operation, settle };
      this.#notify();
      this.#wakeUp();
    });
  }

  /** Reads the device again and takes over what it holds, e.g. after someone used its panel. Open edits go out first. */
  refresh(): Outcome {
    const closed = this.#closedFor();
    if (closed !== undefined) return closed;
    if (this.#owners.size > 0) return refuse("reserved", "some blocks are reserved");
    this.#refresh = true;
    this.#status = "busy";
    this.#notify();
    this.#wakeUp();
    return DONE;
  }

  /** Takes blocks for one owner; nobody else can change them until `release`. */
  reserve(paths: readonly BlockPath[], owner: Owner): Outcome {
    const taken = paths.find((path) => (this.#owners.get(path) ?? owner) !== owner);
    if (taken !== undefined) return refuse("reserved", `${taken} belongs to ${this.#owners.get(taken) ?? "nobody"}`);
    for (const path of paths) this.#owners.set(path, owner);
    this.#notify();
    return DONE;
  }
  release(owner: Owner): void {
    for (const [path, holder] of this.#owners) if (holder === owner) this.#owners.delete(path);
    this.#notify();
  }
  get reserved(): boolean { return this.#owners.size > 0; }
  ownerOf(path: BlockPath): Owner { return this.#owners.get(path) ?? USER; }

  setMetering(on: boolean): void {
    this.#metering = on;
    this.#meterDue = 0;
    this.#wakeUp();
  }

  /** Sends what is still open, says goodbye and closes the link. */
  async close(): Promise<void> {
    if (this.#status === "lost" || this.#status === "closed") return;
    this.#closing = true;
    this.#wakeUp();
    await this.#loop;
  }

  // --- inside -------------------------------------------------------------------------------------

  #closedFor(): Outcome | undefined {
    if (this.#closing || this.#status === "lost" || this.#status === "closed") return refuse("ended", "the connection has ended");
    if (this.#status === "busy") return refuse("busy", "an operation is running");
    return undefined;
  }

  #edited(from: unknown, changes: readonly BlockChange[]) {
    let next = this.#driver.edit(from, changes[0] ?? { path: "", values: {} });
    for (const change of changes.slice(1)) if (next.ok) next = this.#driver.edit(next.value, change);
    return next;
  }

  /** Without a slot from the unit the name decides, if only one slot carries it. */
  #presetIn(state: unknown, slot?: number): { slot: number | undefined; name: string; view: CanonicalState } {
    const name = this.#driver.presetName(state);
    const named = this.#presets.flatMap((entry, n) => (name !== "" && entry.name === name ? [n] : []));
    const found = slot ?? (named.length === 1 ? named[0] : undefined);
    return { slot: found, name: (found === undefined ? undefined : this.#presets[found]?.name) ?? name, view: this.#driver.view(state) };
  }

  /** Makes `next` the target and remembers the way back. */
  #aim(next: unknown, owner: Owner, gesture: string | undefined): Outcome {
    const from = this.view;
    const to = this.#driver.view(next);
    const changed = differences(from, to);
    if (changed.length === 0) return DONE;
    const foreign = changed.find(({ path }) => this.#owners.has(path) && this.#owners.get(path) !== owner);
    if (foreign !== undefined) return refuse("reserved", `${foreign.path} belongs to ${this.#owners.get(foreign.path) ?? "nobody"}`);
    this.#remember(from, to, gesture);
    this.#setTarget(next);
    return DONE;
  }

  #setTarget(next: unknown): void {
    this.#target = next;
    this.#dirty = true;
    this.#unsettled.clear();
    this.#notice = undefined;
    this.#notify();
    this.#wakeUp();
  }

  #remember(from: CanonicalState, to: CanonicalState, gesture: string | undefined): void {
    this.#redo = [];
    const last = this.#undo.at(-1);
    const before = partial(this.#writableOnly(differences(to, from)));
    const after = partial(this.#writableOnly(differences(from, to)));
    if (Object.keys(after).length === 0) return;
    if (gesture !== undefined && last?.gesture === gesture) {
      this.#undo[this.#undo.length - 1] = { gesture, before: overlay(before, last.before), after: overlay(last.after, after) };
      return;
    }
    this.#undo = [...this.#undo.slice(1 - HISTORY_LIMIT), { before, after, gesture }];
  }

  /** Links and notches change by operation only; an undo step must not promise them. */
  #writableOnly(changes: readonly BlockChange[]): readonly BlockChange[] {
    return changes.flatMap(({ path, values }) => {
      const writable = Object.entries(values).filter(([name]) => this.#driver.coverage[path]?.[name] === "write");
      return writable.length === 0 ? [] : [{ path, values: Object.fromEntries(writable) }];
    });
  }

  #travel(from: HistoryEntry[], to: HistoryEntry[], end: "before" | "after"): Outcome {
    const closed = this.#closedFor();
    if (closed !== undefined) return closed;
    const entry = from.at(-1);
    if (entry === undefined) return DONE;
    const foreign = Object.keys(entry[end]).find((path) => this.ownerOf(path) !== USER);
    if (foreign !== undefined) return refuse("reserved", `${foreign} belongs to ${this.ownerOf(foreign)}`);
    const next = this.#driver.restore(this.#target, entry[end]);
    if (!next.ok) return next;
    from.pop();
    to.push({ ...entry, gesture: undefined });
    this.#setTarget(next.value);
    return DONE;
  }

  #notify(): void {
    for (const listener of this.#listeners) listener();
  }

  async #run(): Promise<void> {
    try {
      while (await this.#work());
      await this.#wire.end(true);
      this.#status = "closed";
    } catch (error) {
      this.#failure = error instanceof ExchangeError ? error.failure : { kind: "lost", reason: String(error) };
      this.#status = "lost";
      this.#dirty = false;
      this.#urgent = [];
      this.#reread = false;
      await this.#wire.end(false);
      await this.#wire.rest();
    }
    this.#operation?.settle(refuse("ended", "the connection has ended"));
    this.#operation = undefined;
    this.#notify();
    // known to be closed at once; `close` is done when the unit can be connected again
    if (this.#status === "closed") await this.#wire.rest();
  }

  /** One piece of work; `false` when the session is to end. */
  async #work(): Promise<boolean> {
    this.#wire.check();
    const now = Date.now();
    if (this.#reread) await this.#readAgain();
    else if (this.#metering && !this.#closing && this.#meterDue > 0 && now - this.#meterDue > METER_PATIENCE_MS) await this.#poll();
    else if (this.#urgent.length > 0) await this.#sendUrgent();
    else if (this.#dirty) await this.#sendStep(this.#target, () => void (this.#dirty = false));
    else if (this.#operation !== undefined) await this.#perform();
    else if (this.#refresh) await this.#adopt();
    else if (this.#closing) return false;
    else if (this.#metering && now >= this.#meterDue) await this.#poll();
    else await this.#idle(this.#metering ? this.#meterDue - now : undefined);
    return true;
  }

  #idle(ms: number | undefined): Promise<void> {
    return new Promise((resolve) => {
      const timer = ms === undefined ? undefined : setTimeout(resolve, ms);
      this.#wakeUp = () => {
        clearTimeout(timer);
        this.#wakeUp = () => {};
        resolve();
      };
    });
  }

  async #sendUrgent(): Promise<void> {
    const changes = [...this.#urgent];
    const goal = this.#edited(this.#confirmed, changes);
    const settled = (): void => void this.#urgent.splice(0, changes.length);
    if (goal.ok) await this.#sendStep(goal.value, settled);
    else settled();
  }

  /** Sends the first step of the plan towards `goal`. */
  async #sendStep(goal: unknown, settled: () => void): Promise<void> {
    const plan = this.#driver.plan(this.#confirmed, goal);
    const [first] = plan.ok ? plan.value.requests : [];
    if (!plan.ok || first === undefined) {
      if (!plan.ok) this.#giveUp(plan.error);
      settled();
      this.#notify();
      return;
    }
    const step = plan.value.requests.slice(0, plan.value.firstStep);
    if (step.some((request) => this.#unsettled.has(this.#driver.packet(request).join()))) {
      this.#giveUp({ code: "not-writable", message: "the device did not take the last change" });
      settled();
      return;
    }
    for (const request of step) {
      if (!(await this.#apply(request))) {
        this.#unsettled.add(this.#driver.packet(request).join());
        this.#reread = true;
        return;
      }
    }
  }

  /** `false`: sent, but what it did is not known. */
  async #apply(request: unknown): Promise<boolean> {
    await this.#wire.ask(request);
    const next = this.#driver.predict(this.#confirmed, request);
    if (next === undefined) return false;
    this.#confirmed = next;
    return true;
  }

  /** The device's state stands; the user is told. */
  #giveUp(error: SessionError): void {
    this.#target = this.#confirmed;
    this.#dirty = false;
    this.#urgent = [];
    this.#notice = error;
    this.#notify();
  }

  async #readAgain(): Promise<void> {
    const fresh = await this.#wire.converse(this.#driver.read());
    this.#confirmed = fresh;
    this.#reread = false;
    const kept = this.#driver.restore(fresh, this.#driver.view(this.#target));
    this.#target = kept.ok ? kept.value : fresh;
    this.#dirty = kept.ok;
    if (!kept.ok) this.#notice = kept.error;
    this.#notify();
  }

  async #adopt(): Promise<void> {
    const before = this.#driver.presetName(this.#confirmed);
    this.#confirmed = await this.#wire.converse(this.#driver.read());
    this.#target = this.#confirmed;
    // someone may have loaded another preset at the panel
    if (this.#driver.presetName(this.#confirmed) !== before) this.#loaded = this.#presetIn(this.#confirmed);
    await this.#askLock();
    this.#refresh = false;
    this.#status = "ready";
    this.#notify();
  }

  async #askLock(): Promise<void> {
    if (this.#driver.lockState !== undefined) this.#lock = await this.#wire.converse(this.#driver.lockState());
  }

  /** Sent and, where the unit can be asked, read back. A lock is no value: nothing to undo, nothing to re-read. */
  async #performLock(operation: Extract<Operation, { kind: "lockPanel" | "lockUnit" | "unlockUnit" }>): Promise<Outcome> {
    const plan = this.#driver.operation(this.#confirmed, operation);
    if (!plan.ok) return plan;
    for (const request of plan.value.requests) await this.#wire.ask(request);
    if (this.#driver.effectsOfOperation(this.#confirmed, operation).some(({ kind }) => kind === "connection-ends")) {
      this.#closing = true;
      return DONE;
    }
    await this.#askLock();
    const held = operation.kind === "lockPanel" ? this.#lock?.panel : this.#lock?.unit;
    const wanted = operation.kind === "lockPanel" ? operation.on : operation.kind === "lockUnit";
    return held === undefined || held === wanted ? DONE : refuse("not-writable", "the lock is not as it was set");
  }

  async #perform(): Promise<void> {
    const pending = this.#operation;
    if (pending === undefined) return;
    if (pending.operation.kind === "lockPanel" || pending.operation.kind === "lockUnit" || pending.operation.kind === "unlockUnit") {
      const outcome = await this.#performLock(pending.operation);
      this.#operation = undefined;
      this.#status = "ready";
      this.#notify();
      pending.settle(outcome);
      return;
    }
    const { operation, settle } = pending;
    const before = this.view;
    const plan = this.#driver.operation(this.#confirmed, operation);
    let outcome: Outcome = plan.ok ? DONE : plan;
    if (plan.ok) {
      let known = true;
      for (const request of plan.value.requests) known = (await this.#apply(request)) && known;
      if (!known) this.#confirmed = await this.#wire.converse(this.#driver.read());
      this.#target = this.#confirmed;
      if (operation.kind === "store") {
        const entry = await this.#wire.converse(this.#driver.preset(operation.slot));
        this.#presets = this.#presets.map((old, slot) => (slot === operation.slot ? entry : old));
        if (entry.name !== operation.name.trimEnd()) outcome = refuse("not-writable", "the slot does not carry the new name");
      } else if (operation.kind !== "link" && operation.kind !== "unlink") {
        // values laid back over a coupling that stays would be half an undo
        this.#remember(before, this.view, undefined);
      }
      if (operation.kind === "recall" || operation.kind === "store") this.#loaded = this.#presetIn(this.#confirmed, operation.slot);
    }
    this.#operation = undefined;
    this.#status = "ready";
    this.#notify();
    settle(outcome);
  }

  async #poll(): Promise<void> {
    const { meterRequests } = this.#driver;
    const request = meterRequests[this.#meterTurn % meterRequests.length];
    this.#meterTurn += 1;
    this.#meterDue = Date.now() + this.profile.meters.intervalMs;
    const reading = this.#driver.meters(await this.#wire.ask(request));
    if (reading === undefined) return;
    const { first, levels, limiting, clipping } = reading;
    this.#meters = {
      levels: this.#meters.levels.map((old, n) => (n >= first && n < first + levels.length ? levels[n - first] : old)),
      limiting: limiting ?? this.#meters.limiting,
      clipping: clipping ?? this.#meters.clipping,
    };
    this.#notify();
  }
}

/** `over` laid on `under`, field by field. */
function overlay(under: CanonicalState, over: CanonicalState): CanonicalState {
  return Object.fromEntries([...new Set([...Object.keys(under), ...Object.keys(over)])].map((path) => [path, { ...under[path], ...over[path] }]));
}
