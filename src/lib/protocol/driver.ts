/**
 * What every device driver offers. Pure and synchronous: a driver says which requests to send, what
 * the answers mean and what a request does; sending, waiting and re-reading is `session`'s work.
 */

import type { BlockChange, BlockPath, CanonicalState } from "../catalogue/index.ts";
import type { FieldAccess } from "./block-table.ts";
import { fail, ok, type ProtocolError, type Result } from "./result.ts";

/**
 * The requests that turn one state into another, in order. `complete: false`: the last request has an
 * effect that is not known (`predict` gives `undefined`), so the caller sends these, reads the device again
 * and plans the rest from what it read.
 */
export interface Plan<R> {
  readonly requests: readonly R[];
  readonly complete: boolean;
  /**
   * How many requests from the front belong together. A caller may stop after them and plan again — newer
   * edits then replace what has not been sent — but never in between.
   */
  readonly firstStep: number;
}

export interface StripRef {
  readonly side: "input" | "output";
  /** 0-based within its side. */
  readonly index: number;
}

/** What an edit or operation changes or discards besides its target. The UI confirms these. */
export type Effect =
  /** The device copies one strip over another; the target's old values are gone, except the blocks in `keeps`. */
  | { readonly kind: "strip-overwritten"; readonly target: StripRef; readonly source: StripRef; readonly keeps: readonly string[] }
  /** Every value of the working state is replaced. */
  | { readonly kind: "working-state-replaced" }
  | { readonly kind: "slot-overwritten"; readonly slot: number }
  | { readonly kind: "notches-removed"; readonly target: StripRef }
  /** The unit's password is another one from now on. */
  | { readonly kind: "password-replaced" }
  /** Whoever connects has to give the password. `at-power-on`: again each time the unit is switched on. */
  | { readonly kind: "password-required"; readonly when: "always" | "at-power-on" }
  /** The unit locks at once, so the session has to end. */
  | { readonly kind: "connection-ends" };

/** Named actions that are no change of a value. A slot is the index into the profile's slot list. */
export type Operation =
  | { readonly kind: "recall"; readonly slot: number }
  | { readonly kind: "store"; readonly slot: number; readonly name: string }
  | { readonly kind: "copy"; readonly source: StripRef; readonly destination: StripRef }
  /** Couples strips of one side. The leftmost leads and overwrites the others. */
  | { readonly kind: "link"; readonly side: StripRef["side"]; readonly indices: readonly number[] }
  /** Dissolves every group one of the strips belongs to. */
  | { readonly kind: "unlink"; readonly side: StripRef["side"]; readonly indices: readonly number[] }
  /** Removes every notch, the fixed ones too, or only the live ones. */
  | { readonly kind: "clearNotches"; readonly input: number; readonly scope: "live" | "all" }
  /** The unit's own panel, without a password. */
  | { readonly kind: "lockPanel"; readonly on: boolean }
  /** Sets the password and requires it from then on: one action, so nobody locks a unit with a password they do not know. */
  | { readonly kind: "lockUnit"; readonly password: string }
  /** The password is no longer asked for; it stays stored. */
  | { readonly kind: "unlockUnit" };
export type OperationKind = Operation["kind"];

/**
 * A conversation with the device: yields a request, receives its answer. Whoever runs it does the waiting,
 * so the order of a connect stays device knowledge and testable without a link.
 */
export type Dialogue<R, A, T> = Generator<R, Result<T>, A>;

export interface OpenOptions {
  readonly password?: string;
  /** Whether a unit that reports itself this way is one the profile describes. */
  readonly accepts: (identity: string) => boolean;
}

export interface Opened {
  /** What the unit says it is; absent when the protocol has no such answer. */
  readonly identity?: string;
  /**
   * `locked`: a password is needed. `rejected`: the given one was refused. `expired`: a lock of its own that
   * only the original tool lifts. `foreign`: another model — nothing further was asked.
   */
  readonly access: "open" | "locked" | "rejected" | "expired" | "foreign";
  readonly lock?: LockState;
}

/** As far as the unit says so. No part of the canonical state: it must not get into files, undo steps or presets. */
export interface LockState {
  readonly panel?: boolean;
  readonly unit?: boolean;
}

export interface PresetEntry {
  readonly name?: string;
  readonly empty: boolean;
}

export interface Loaded<S> {
  readonly state: S;
  /** One entry per slot. */
  readonly presets: readonly PresetEntry[];
  /** The slot loaded or stored last, where the unit says so. */
  readonly slot?: number;
}

/** Levels of neighbouring channels, inputs first, then outputs. */
export interface MeterReading {
  readonly first: number;
  /** dB on the profile's meter scale; `null` = no signal. */
  readonly levels: readonly (number | null)[];
  /** Per output, where the device says so: its limiter — or its compressor, see the profile — is acting. */
  readonly limiting?: readonly boolean[];
  /** Per channel, inputs first, where the device says so: it clips. */
  readonly clipping?: readonly boolean[];
}

export type Framer<F> = (chunk: Uint8Array) => { readonly frames: readonly F[]; readonly errors: readonly ProtocolError[] };

export interface DeviceDriver<State, Request, Answer, Frame> {
  // the wire
  /** The request's frame. */
  encode(request: Request): Uint8Array;
  /** The bytes handed to the link for it. */
  packet(request: Request): Uint8Array;
  /** Cuts one connection's bytes into frames; it keeps a half-received one, so each link gets its own. */
  framer(): Framer<Frame>;
  answered(request: Request): boolean;
  answer(request: Request, frame: Frame): Result<Answer>;

  // conversations
  open(options: OpenOptions): Dialogue<Request, Answer, Opened>;
  load(): Dialogue<Request, Answer, Loaded<State>>;
  /** The state alone, after something whose effect is not known. */
  read(): Dialogue<Request, Answer, State>;
  /** One slot's directory entry, after a store. */
  preset(slot: number): Dialogue<Request, Answer, PresetEntry>;
  /** Absent where the unit cannot be asked while it is in use. */
  lockState?(): Dialogue<Request, Answer, LockState>;
  readonly goodbye: Request;
  /** One round of polling: every channel once. */
  readonly meterRequests: readonly Request[];
  meters(answer: Answer): MeterReading | undefined;

  // the state
  /** A state the device could hold, with nothing in it that came from a unit; the demo mode starts from it. */
  blank(): State;
  predict(state: State, request: Request): State | undefined;
  plan(before: State, after: State): Result<Plan<Request>>;
  readonly operations: readonly OperationKind[];
  operation(state: State, operation: Operation): Result<Plan<Request>>;
  effectsOfChange(before: State, after: State): readonly Effect[];
  effectsOfOperation(state: State, operation: Operation): readonly Effect[];

  /** Name of the preset loaded or stored last, as the unit keeps it with its working state; "" = none. */
  presetName(state: State): string;

  // the canonical side
  view(state: State): CanonicalState;
  /** A user's edit: snaps to the grid, refuses what is off range, and moves coupled strips along. */
  edit(state: State, change: BlockChange): Result<State>;
  /** Lays values over a state without any coupling: an undo, a file, or the target after a re-read. */
  restore(state: State, target: CanonicalState): Result<State>;
  /** Every block and field the driver knows. What the profile adds beyond it is not controllable. */
  readonly coverage: Readonly<Record<BlockPath, Readonly<Record<string, FieldAccess>>>>;
}

/** A driver whose own types nobody outside it needs to know. */
export type AnyDriver = DeviceDriver<unknown, unknown, unknown, unknown>;

/**
 * Collects a plan while following the state it leads to: each step compares the target with `current`, not
 * with the starting state, so a request that also changes something else is accounted for. After a request
 * of unknown effect it takes no more.
 */
export class Planner<State, Request> {
  #current: State;
  readonly #requests: Request[] = [];
  #complete = true;
  #firstStep = 0;
  #inGroup = false;
  readonly #predict: (state: State, request: Request) => State | undefined;

  constructor(start: State, predict: (state: State, request: Request) => State | undefined) {
    this.#current = start;
    this.#predict = predict;
  }

  get current(): State {
    return this.#current;
  }

  send(request: Request): void {
    if (!this.#complete) return;
    this.#requests.push(request);
    if (this.#firstStep === 0 && !this.#inGroup) this.#firstStep = 1;
    const next = this.#predict(this.#current, request);
    if (next === undefined) this.#complete = false;
    else this.#current = next;
  }

  /** What `body` sends goes out without anything in between. */
  together(body: () => void): void {
    this.#inGroup = true;
    body();
    this.#inGroup = false;
    if (this.#firstStep === 0) this.#firstStep = this.#requests.length;
  }

  /** Refuses the whole plan when one request carries a value the device cannot take. */
  finish(encode: (request: Request) => Uint8Array): Result<Plan<Request>> {
    for (const request of this.#requests) {
      try {
        encode(request);
      } catch (error) {
        if (error instanceof RangeError) return fail("field-out-of-range", error.message);
        throw error;
      }
    }
    return ok({ requests: this.#requests, complete: this.#complete, firstStep: this.#firstStep });
  }
}

/** Structural equality of raw state: numbers, booleans, bytes, lists and plain blocks. */
export function same(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
  if (a instanceof Map && b instanceof Map) return a.size === b.size && [...a].every(([key, value]) => b.has(key) && same(value, b.get(key)));
  const left = Object.entries(a);
  const right = b as Record<string, unknown>;
  return left.length === Object.keys(b).length && left.every(([key, value]) => key in right && same(value, right[key]));
}
