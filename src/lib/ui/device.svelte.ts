/**
 * The one connected device, as the components see it: a reactive face of `DeviceSession` plus everything
 * around it — connecting, confirming, messages, reconnecting.
 */

import { BLOCK_TYPES, type BlockChange, type BlockPath, type BlockTypeId, type BlockValues, type CanonicalState, type ParamId } from "../catalogue/index.ts";
import type { AnyDriver, Effect, LockState, Operation, PresetEntry, StripRef } from "../protocol/driver.ts";
import type { DeviceProfile } from "../profiles/types.ts";
import type { RegistryEntry } from "../profiles/registry.ts";
import { describedBlocks, type DescribedBlock } from "../profiles/walk.ts";
import { demoDevice, demoLock, type DemoLock } from "../session/demo.ts";
import { openSession, type DeviceSession, type LoadedPreset, type MeterLevels, type OpenResult, type Outcome, type SessionError } from "../session/device-session.ts";
import { ExchangeError, type LinkFailure } from "../session/exchange.ts";
import { reconnect } from "../session/reconnect.ts";
import { openTransport, reopenTransport } from "../transport/connect.ts";
import { PickerCancelled, type Link } from "../transport/link.ts";
import { locale } from "./locale.svelte.ts";
import type { MessageKey } from "./messages.ts";

export type Phase =
  | { readonly kind: "choose" }
  | { readonly kind: "opening"; readonly entry: RegistryEntry; readonly answers: number }
  | { readonly kind: "password"; readonly entry: RegistryEntry; readonly rejected: boolean; readonly demo: boolean }
  | { readonly kind: "open" }
  | { readonly kind: "lost" };

export interface Question {
  readonly title: string;
  readonly lines: readonly string[];
  readonly action: string;
  readonly answer: (yes: boolean) => void;
}
export interface Notice {
  readonly id: number;
  readonly kind: "info" | "error";
  readonly text: string;
}

const NO_METERS: MeterLevels = { levels: [], limiting: [], clipping: [] };
const NOTICE_MS = 6000;
const ERROR_TEXTS: Partial<Record<SessionError["code"], MessageKey>> = {
  "field-out-of-range": "error.range", "not-writable": "error.notTaken", busy: "error.busy", reserved: "error.reserved", ended: "error.ended",
};
const FAILURE_TEXTS: Readonly<Record<LinkFailure["kind"], MessageKey>> = {
  timeout: "error.timeout", lost: "error.unplugged", protocol: "error.protocol", "unexpected-frame": "error.protocol",
};

export const pathOf = ({ side, index }: StripRef): string => `${side === "input" ? "in" : "out"}.${index}`;

class Device {
  phase = $state.raw<Phase>({ kind: "choose" });
  profile = $state.raw<DeviceProfile | undefined>(undefined);
  demo = $state(false);
  view = $state.raw<CanonicalState>({});
  presets = $state.raw<readonly PresetEntry[]>([]);
  loaded = $state.raw<LoadedPreset | undefined>(undefined);
  lock = $state.raw<LockState | undefined>(undefined);
  meters = $state.raw<MeterLevels>(NO_METERS);
  pending = $state(false);
  busy = $state(false);
  /** Why the last attempt to reconnect failed. */
  retryProblem = $state.raw<string | undefined>(undefined);
  canUndo = $state(false);
  canRedo = $state(false);
  identity = $state.raw<string | undefined>(undefined);
  untested = $state(false);
  question = $state.raw<Question | undefined>(undefined);
  notices = $state.raw<readonly Notice[]>([]);
  /** Why the last attempt to connect ended, on the start page. */
  problem = $state.raw<readonly string[]>([]);
  /** Why a connection ended that was meant to, on the start page. */
  farewell = $state.raw<string | undefined>(undefined);

  #session: DeviceSession | undefined;
  #entry: RegistryEntry | undefined;
  #driver: AnyDriver | undefined;
  #retry: AbortController | undefined;
  readonly #demoLocks = new Map<RegistryEntry, DemoLock>();
  #shownNotice: SessionError | undefined;
  #noticeId = 0;

  readonly blocks: ReadonlyMap<BlockPath, DescribedBlock> = $derived(new Map(this.profile === undefined ? [] : describedBlocks(this.profile).map((block) => [block.path, block])));
  /** An assistant has the unit for itself. */
  reserved = $state(false);
  readonly editable: boolean = $derived(this.phase.kind === "open" && !this.busy && !this.reserved);

  /** A connection has just been opened. */
  onOpened: (session: DeviceSession) => void = () => {};
  /** The user is about to end the connection: the last moment to send something. */
  onLeaving: () => void = () => {};

  // --- reading ------------------------------------------------------------------------------------

  values = (path: BlockPath): BlockValues => this.view[path] ?? {};
  coverage = (path: BlockPath, field: string) => this.#driver?.coverage[path]?.[field];

  stripName = (strip: StripRef): string => {
    const name = this.view[`${pathOf(strip)}.name`]?.["name"];
    return typeof name === "string" && name.trim() !== "" ? name.trim() : this.defaultName(strip);
  };
  defaultName = ({ side, index }: StripRef): string => this.profile?.topology[side === "input" ? "inputs" : "outputs"][index]?.name ?? "";

  /** The strips coupled with this one, itself included; just itself when it is alone. */
  coupledWith = (strip: StripRef): readonly number[] => {
    const strips = this.profile?.topology[strip.side === "input" ? "inputs" : "outputs"] ?? [];
    const group = this.profile?.links.find(({ side }) => side === strip.side)?.membership;
    if (group?.kind === "modeSelected") return this.view[group.path]?.[group.field] === group.value ? strips.map((_, n) => n) : [strip.index];
    const members = strips.map((_, index) => this.view[`${pathOf({ side: strip.side, index })}.link`]?.["members"]).find((list) => Array.isArray(list) && list.includes(strip.index));
    return Array.isArray(members) ? members : [strip.index];
  };

  /** `InA · Parametric EQ · Band 3 · Gain`, for lists of changes. */
  describe = (path: BlockPath, field: string): string => {
    const [first = "", index = "", ...rest] = path.split(".");
    const block = this.blocks.get(path);
    const parts: string[] = [];
    if (first === "in" || first === "out") {
      parts.push(this.stripName({ side: first === "in" ? "input" : "output", index: Number(index) }));
      const parent = this.blocks.get(rest.length > 1 ? path.slice(0, path.lastIndexOf(".")) : path);
      const [id = ""] = rest;
      if (id === "highPass" || id === "lowPass") parts.push(locale.block(id));
      else if (rest.length > 1) parts.push(locale.block(parent?.type ?? (id as BlockTypeId)));
      else if (block !== undefined && !["gain", "mute", "polarity", "delay", "name"].includes(block.type)) parts.push(locale.block(block.type));
      if (rest.length > 1) parts.push(locale.t(block?.type === "filterCell" ? "cell" : "band", { n: Number(rest[1]) + 1 }));
    } else if (first === "matrix") {
      parts.push(this.stripName({ side: "output", index: Number(index) }));
    } else if (block !== undefined) {
      parts.push(locale.block(block.type));
    }
    if (block !== undefined) parts.push(locale.parameter((BLOCK_TYPES[block.type] as Readonly<Record<string, ParamId>>)[field] ?? "gain"));
    return parts.join(" · ");
  };

  // --- connecting ---------------------------------------------------------------------------------

  /**
   * Must start inside a user gesture: the browser asks which device it may use. Unless it was `picked` before: with a
   * password the user has chosen the device a moment ago.
   */
  async connect(entry: RegistryEntry, password?: string, picked = password !== undefined): Promise<void> {
    this.problem = [];
    this.farewell = undefined;
    this.phase = { kind: "opening", entry, answers: 0 };
    try {
      const profile = await entry.load();
      const [transport] = profile.transports;
      if (transport === undefined || profile.driver === undefined) throw new Error("the profile names no way to the device");
      const link = (picked ? await reopenTransport(transport) : undefined) ?? (await openTransport(transport));
      await this.#open(entry, profile, await profile.driver(), link, password);
    } catch (error) {
      this.phase = { kind: "choose" };
      if (error instanceof PickerCancelled) this.problem = [locale.t("cancelled")];
      else if (error instanceof ExchangeError) this.problem = [locale.t("openFailed"), locale.t(FAILURE_TEXTS[error.failure.kind]), locale.t("busyPort")];
      else this.problem = [locale.t("openFailed"), locale.t("busyPort"), error instanceof Error ? error.message : String(error)];
    }
  }

  async startDemo(entry: RegistryEntry, password?: string): Promise<void> {
    this.problem = [];
    this.farewell = undefined;
    const profile = await entry.load();
    if (profile.driver === undefined) return;
    const { driver, link } = demoDevice(profile, await profile.driver(), this.#demoLockOf(entry, profile));
    this.demo = true;
    await this.#open(entry, profile, driver, link, password);
  }

  /** Kept while the page is open, so that a lock set in the demo asks for its password there. */
  #demoLockOf(entry: RegistryEntry, profile: DeviceProfile): DemoLock {
    const lock = this.#demoLocks.get(entry) ?? demoLock(profile);
    this.#demoLocks.set(entry, lock);
    return lock;
  }

  async #open(entry: RegistryEntry, profile: DeviceProfile, driver: AnyDriver, link: Link, password?: string): Promise<void> {
    const onProgress = (answers: number): void => {
      if (this.phase.kind === "opening") this.phase = { ...this.phase, answers };
    };
    this.#accept(entry, profile, driver, await openSession({ profile, driver, link, onProgress, ...(password === undefined ? {} : { password }) }));
  }

  #accept(entry: RegistryEntry, profile: DeviceProfile, driver: AnyDriver, result: OpenResult): void {
    if (result.kind === "refused") {
      const { reason, identity } = result;
      const { demo } = this;
      this.#leave();
      if (reason === "locked" || reason === "rejected") {
        this.phase = { kind: "password", entry, rejected: reason === "rejected", demo };
        return;
      }
      this.problem = [reason === "expired" ? locale.t("expired") : identity === undefined ? locale.t("noAnswerModel", { n: entry.model }) : locale.t("foreign", { n: identity })];
      return;
    }
    const { session } = result;
    this.#entry = entry;
    this.#driver = driver;
    this.#session = session;
    this.profile = profile;
    this.identity = session.identity;
    this.untested = session.firmware === "untested";
    session.subscribe(() => this.#sync(session));
    session.setMetering(true);
    this.phase = { kind: "open" };
    this.#sync(session);
    this.onOpened(session);
  }

  #sync(session: DeviceSession): void {
    if (session !== this.#session) return;
    this.view = session.view;
    this.presets = session.presets;
    this.loaded = session.loaded;
    this.lock = session.lock;
    this.meters = session.meters;
    this.pending = session.pending;
    this.busy = session.status === "busy";
    this.reserved = session.reserved;
    this.canUndo = session.canUndo;
    this.canRedo = session.canRedo;
    if (session.notice !== undefined && session.notice !== this.#shownNotice) this.#complain(session.notice);
    this.#shownNotice = session.notice;
    // it ended itself: the unit has just been locked
    if (session.status === "closed") {
      this.#leave();
      this.farewell = locale.t("lockedNow");
      return;
    }
    if (session.status === "lost" && this.phase.kind === "open") void this.#recover();
  }

  async #recover(): Promise<void> {
    this.phase = { kind: "lost" };
    this.retryProblem = undefined;
    this.meters = NO_METERS;
    this.question?.answer(false);
    const { profile } = this;
    const [transport] = profile?.transports ?? [];
    if (profile === undefined || transport === undefined || this.#entry === undefined || this.#driver === undefined) return;
    const retry = new AbortController();
    this.#retry = retry;
    const result = await reconnect({
      profile,
      driver: this.#driver,
      signal: retry.signal,
      reopen: () => reopenTransport(transport),
      onFailed: (reason) => (this.retryProblem = reason ?? locale.t("unitNotThere")),
    });
    if (result === undefined) return;
    this.#accept(this.#entry, profile, this.#driver, result);
    if (result.kind === "open") this.tell(locale.t("reconnected"));
  }

  /** From the lost state: ask the user for the device again. */
  async pickAgain(): Promise<void> {
    this.#retry?.abort();
    const entry = this.#entry;
    this.#leave();
    if (entry !== undefined) await this.connect(entry);
  }

  async disconnect(): Promise<void> {
    this.onLeaving();
    this.#retry?.abort();
    const session = this.#session;
    this.#leave();
    await session?.close();
  }

  /** For the acceptance run, which drives the session itself. */
  get session(): DeviceSession | undefined {
    return this.#session;
  }
  /** Ends the connection properly and opens a new one, which reads everything from the unit. */
  async reopen(): Promise<DeviceSession> {
    const { profile } = this;
    const [transport] = profile?.transports ?? [];
    const [entry, driver, old] = [this.#entry, this.#driver, this.#session];
    if (profile === undefined || transport === undefined || entry === undefined || driver === undefined || old === undefined) throw new Error("not connected");
    if (this.demo) return old;
    this.#session = undefined;
    await old.close();
    try {
      const link = await reopenTransport(transport);
      if (link === undefined) throw new Error("the browser cannot reopen the device");
      this.#accept(entry, profile, driver, await openSession({ profile, driver, link }));
    } catch (error) {
      // nothing is open any more, and the page has to say so
      void this.#recover();
      throw error;
    }
    if (this.#session === undefined) throw new Error("the unit refused the new connection");
    return this.#session;
  }

  cancelPassword(): void {
    this.#leave();
  }

  #leave(): void {
    this.question?.answer(false);
    this.#session = undefined;
    this.#driver = undefined;
    this.profile = undefined;
    this.view = {};
    this.loaded = undefined;
    this.lock = undefined;
    this.meters = NO_METERS;
    this.demo = false;
    this.busy = false;
    this.reserved = false;
    this.pending = false;
    this.notices = [];
    this.phase = { kind: "choose" };
  }

  // --- changing -----------------------------------------------------------------------------------

  /** One undo step. Asks first when the change discards more than what it changes. */
  change(changes: readonly BlockChange[], gesture?: string): void {
    const session = this.#session;
    if (session === undefined) return;
    const apply = (): void => this.#report(session.change(changes, gesture === undefined ? {} : { gesture }));
    const effects = session.effectsOfChange(changes);
    if (effects.length === 0) {
      apply();
      return;
    }
    void this.ask(locale.t("confirm"), this.#explain(effects), locale.t("goOn")).then((yes) => yes && apply());
  }

  set(path: BlockPath, values: BlockValues, gesture?: string): void {
    this.change([{ path, values }], gesture);
  }

  undo(): void {
    if (this.#session !== undefined) this.#report(this.#session.undo());
  }
  redo(): void {
    if (this.#session !== undefined) this.#report(this.#session.redo());
  }
  refresh(): void {
    if (this.#session !== undefined) this.#report(this.#session.refresh());
  }

  /** Asks first when the operation discards something. Resolves to whether it was done. */
  async operate(operation: Operation, action: string, title = action): Promise<boolean> {
    const session = this.#session;
    if (session === undefined) return false;
    const effects = session.effectsOfOperation(operation).filter((effect) => effect.kind !== "slot-overwritten" || this.presets[effect.slot]?.empty === false);
    const reversible = ["recall", "copy", "lockUnit"].includes(operation.kind);
    const final = effects.length > 0 && !reversible ? [locale.t("effect.noUndo")] : [];
    if (effects.length > 0 && !(await this.ask(title, [...this.#explain(effects), ...final], action))) return false;
    const outcome = await session.operate(operation);
    this.#report(outcome);
    return outcome.ok;
  }

  previewRestore = (state: CanonicalState) => this.#session?.preview(state);
  restore(state: CanonicalState): void {
    if (this.#session !== undefined) this.#report(this.#session.restore(state));
  }

  ask(title: string, lines: readonly string[], action: string): Promise<boolean> {
    this.question?.answer(false);
    return new Promise((resolve) => {
      const answer = (yes: boolean): void => {
        this.question = undefined;
        resolve(yes);
      };
      this.question = { title, lines, action, answer };
    });
  }

  tell(text: string, kind: Notice["kind"] = "info"): void {
    if (this.notices.some((notice) => notice.text === text)) return;
    const id = (this.#noticeId += 1);
    this.notices = [...this.notices, { id, kind, text }];
    setTimeout(() => this.dismiss(id), NOTICE_MS);
  }
  dismiss(id: number): void {
    this.notices = this.notices.filter((notice) => notice.id !== id);
  }

  #report(outcome: Outcome): void {
    if (!outcome.ok) this.#complain(outcome.error);
  }
  #complain({ code }: SessionError): void {
    this.tell(locale.t(ERROR_TEXTS[code] ?? "error.other"), "error");
  }

  #explain(effects: readonly Effect[]): string[] {
    return effects.map((effect) => {
      switch (effect.kind) {
        case "strip-overwritten": return locale.t("effect.strip", { a: this.stripName(effect.target), b: this.stripName(effect.source) });
        case "working-state-replaced": return `${locale.t("effect.working")} ${locale.t("effect.loud")}`;
        case "slot-overwritten": return locale.t("effect.slot", { a: this.profile?.presets.slots[effect.slot]?.label ?? "" });
        case "password-replaced": return locale.t("effect.password");
        case "password-required": return locale.t(effect.when === "always" ? "effect.asked" : "effect.askedAtPowerOn");
        case "connection-ends": return locale.t("effect.ends");
        case "notches-removed": return locale.t("effect.notches", { a: this.stripName(effect.target) });
      }
    });
  }
}

export const device = new Device();
