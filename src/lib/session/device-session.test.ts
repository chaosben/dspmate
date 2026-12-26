/** The session against a toy device: its behaviour, not any protocol's. The real drivers run against recorded traffic in the author's analysis tools. */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AnyDriver, DeviceDriver, Framer, Operation } from "../protocol/driver.ts";
import { fail, ok } from "../protocol/result.ts";
import type { DeviceProfile } from "../profiles/types.ts";
import { profile as template } from "../profiles/phonic-i2600.ts";
import type { Link } from "../transport/link.ts";
import { USER, openSession, type DeviceSession } from "./device-session.ts";
import { reconnect } from "./reconnect.ts";

/** Gains by block. `odd` has a write whose effect cannot be predicted. */
type State = Readonly<Record<string, number>>;
type Request =
  | { readonly kind: "hello" | "read" | "poll" | "bye" }
  | { readonly kind: "set"; readonly path: string; readonly value: number }
  | { readonly kind: "recall" }
  | { readonly kind: "store"; readonly name: string }
  | { readonly kind: "name" };
interface Answer { readonly state?: State; readonly name?: string; readonly identity?: string; readonly levels?: readonly number[] }

const START: State = { "in.0.gain": 0, "in.1.gain": 0, "out.0.gain": 0, odd: 0 };
const encode = (value: unknown): Uint8Array => new TextEncoder().encode(JSON.stringify(value));
const decode = <T>(bytes: Uint8Array): T => JSON.parse(new TextDecoder().decode(bytes)) as T;
const plan = (requests: readonly Request[], complete = true) => ok({ requests, complete, firstStep: Math.min(1, requests.length) });
const isGain = (path: string, value: unknown): value is number => path in START && typeof value === "number" && Math.abs(value) <= 40;

const toy: DeviceDriver<State, Request, Answer, Answer> = {
  encode, packet: encode,
  framer: (): Framer<Answer> => (chunk) => ({ frames: [decode<Answer>(chunk)], errors: [] }),
  answered: () => true,
  answer: (_request, frame) => ok(frame),
  *open({ accepts, password }) {
    const { identity = "" } = yield { kind: "hello" };
    if (!accepts(identity)) return ok({ identity, access: "foreign" });
    return ok({ identity, access: identity.endsWith("locked") && password !== "1234" ? "locked" : "open" });
  },
  *load() {
    return ok({ state: (yield { kind: "read" }).state ?? {}, presets: [{ empty: true }] });
  },
  *read() {
    return ok((yield { kind: "read" }).state ?? {});
  },
  *preset() {
    const { name } = yield { kind: "name" };
    return ok(name === undefined ? { empty: true } : { empty: false, name });
  },
  goodbye: { kind: "bye" },
  meterRequests: [{ kind: "poll" }],
  meters: ({ levels }) => (levels === undefined ? undefined : { first: 0, levels }),
  blank: () => START,
  presetName: () => "",
  predict(state, request) {
    if (request.kind === "recall" || (request.kind === "set" && request.path === "odd")) return undefined;
    return request.kind === "set" ? { ...state, [request.path]: request.value } : state;
  },
  plan(before, after) {
    const changed = Object.keys(after).filter((path) => before[path] !== after[path]);
    return plan(changed.map((path) => ({ kind: "set", path, value: after[path] ?? 0 })), !changed.includes("odd"));
  },
  operations: ["recall", "store"],
  operation: (_state, operation) =>
    operation.kind === "recall" ? plan([{ kind: "recall" }], false)
      : operation.kind === "store" ? plan([{ kind: "store", name: operation.name }])
        : fail("unsupported-operation", operation.kind),
  effectsOfChange: () => [],
  effectsOfOperation: () => [],
  view: (state) => Object.fromEntries(Object.entries(state).map(([path, gain]) => [path, { gain }])),
  edit(state, { path, values }) {
    const { gain } = values;
    return isGain(path, gain) ? ok({ ...state, [path]: gain }) : fail("field-out-of-range", path);
  },
  restore: (state, target) => ok({ ...state, ...Object.fromEntries(Object.entries(target).map(([path, { gain }]) => [path, Number(gain)])) }),
  coverage: Object.fromEntries(Object.keys(START).map((path) => [path, { gain: "write" as const }])),
};

class Device implements Link {
  readonly details = {};
  state: State = START;
  identity = "TOY 1";
  name: string | undefined;
  /** What the device makes of a write to `odd`. */
  odd = (value: number): number => value;
  mute = false;
  open = true;
  readonly log: Request[] = [];
  readonly #answerMs: number;
  #onData: (chunk: Uint8Array) => void = () => {};
  #onLost: (reason: string) => void = () => {};

  constructor(answerMs = 10) {
    this.#answerMs = answerMs;
  }
  async send(bytes: Uint8Array): Promise<void> {
    const request = decode<Request>(bytes);
    this.log.push(request);
    if (this.mute) return;
    const answer = this.#act(request);
    setTimeout(() => void (this.open && this.#onData(encode(answer))), this.#answerMs);
  }
  #act(request: Request): Answer {
    switch (request.kind) {
      case "hello": return { identity: this.identity };
      case "read": return { state: this.state };
      case "poll": return { levels: [1, 2] };
      case "name": return this.name === undefined ? {} : { name: this.name };
      case "store": this.name = request.name; return {};
      case "recall": this.state = { ...START, "in.0.gain": -7 }; return {};
      case "set": this.state = { ...this.state, [request.path]: request.path === "odd" ? this.odd(request.value) : request.value }; return {};
      case "bye": return {};
    }
  }
  onData(listener: (chunk: Uint8Array) => void): void { this.#onData = listener; }
  onLost(listener: (reason: string) => void): void { this.#onLost = listener; }
  async close(): Promise<void> { this.open = false; }
  pull(): void { this.open = false; this.#onLost("unplugged"); }
  writes(path: string): number[] {
    return this.log.flatMap((request) => (request.kind === "set" && request.path === path ? [request.value] : []));
  }
}

const profile: DeviceProfile = {
  ...template,
  identity: { manufacturer: "Toy", model: "Toy", selfReport: { prefix: "TOY ", tested: ["TOY 1", "TOY locked"] }, testedVersions: [] },
  timing: { answerTimeoutMs: 500 },
  meters: { ...template.meters, intervalMs: 100, channels: template.meters.channels.slice(0, 2) },
};
const driver = toy as unknown as AnyDriver;
const later = (ms: number) => vi.advanceTimersByTimeAsync(ms);

async function connect(device = new Device(), extra: { password?: string } = {}) {
  const opening = openSession({ profile, driver, link: device, ...extra });
  await later(100);
  const result = await opening;
  if (result.kind !== "open") throw new Error(`refused: ${result.reason}`);
  return { device, session: result.session };
}
const gain = (path: string, value: number) => [{ path, values: { gain: value } }];
const code = (outcome: ReturnType<DeviceSession["change"]>) => (outcome.ok ? "ok" : outcome.error.code);

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

describe("opening", () => {
  it("reads the state and says goodbye at the end", async () => {
    const { device, session } = await connect();
    expect(session.view["in.0.gain"]).toEqual({ gain: 0 });
    expect(session.firmware).toBe("tested");
    void session.close();
    await later(100);
    expect(session.status).toBe("closed");
    expect(device.log.at(-1)).toEqual({ kind: "bye" });
    expect(device.open).toBe(false);
    expect(code(session.change(gain("in.0.gain", 1)))).toBe("ended");
  });

  it.each([["OTHER 1", "foreign"], ["TOY locked", "locked"]])("refuses %s as %s and lets go of it", async (identity, reason) => {
    const device = new Device();
    device.identity = identity;
    const opening = openSession({ profile, driver, link: device });
    await later(100);
    expect(await opening).toEqual({ kind: "refused", reason, identity });
    expect(device.log.map((request) => request.kind)).toEqual(["hello", "bye"]);
    expect(device.open).toBe(false);
  });

  it("opens a locked unit with its password", async () => {
    const device = new Device();
    device.identity = "TOY locked";
    expect((await connect(device, { password: "1234" })).session.status).toBe("ready");
  });

  it("names an untested firmware and writes to it all the same", async () => {
    const device = new Device();
    device.identity = "TOY 2";
    const { session } = await connect(device);
    expect(session.firmware).toBe("untested");
    expect(code(session.change(gain("in.0.gain", 1)))).toBe("ok");
  });

  it("closes the link when the device does not answer", async () => {
    const device = new Device();
    device.mute = true;
    const opening = openSession({ profile, driver, link: device }).catch((error: unknown) => String(error));
    await later(600);
    expect(await opening).toContain("no answer within 500 ms");
    expect(device.open).toBe(false);
  });
});

describe("edits", () => {
  it("sends only the newest value of a moving fader", async () => {
    const { device, session } = await connect(new Device(20));
    for (let value = 1; value <= 40; value += 1) {
      session.change(gain("in.0.gain", value), { gesture: "a" });
      await later(1);
    }
    expect(session.view["in.0.gain"]).toEqual({ gain: 40 });
    expect(session.pending).toBe(true);
    await later(100);
    expect(session.pending).toBe(false);
    expect(device.state["in.0.gain"]).toBe(40);
    expect(device.writes("in.0.gain").length).toBeLessThan(5);
  });

  it("takes all changes of a group or none", async () => {
    const { device, session } = await connect();
    expect(code(session.change([...gain("in.0.gain", 3), ...gain("in.1.gain", 99)]))).toBe("field-out-of-range");
    await later(100);
    expect(device.writes("in.0.gain")).toEqual([]);
  });

  it("sends urgent changes ahead of everything still open", async () => {
    const { device, session } = await connect();
    session.change([...gain("in.0.gain", 3), ...gain("in.1.gain", 4)]);
    await later(1);
    session.change(gain("out.0.gain", -20), { urgent: true });
    await later(200);
    const order = device.log.flatMap((request) => (request.kind === "set" ? [request.path] : []));
    expect(order).toEqual(["in.0.gain", "out.0.gain", "in.1.gain"]);
  });

  it("reads again after a write of unknown effect, and keeps edits made meanwhile", async () => {
    const { device, session } = await connect();
    session.change(gain("odd", 5));
    await later(15);
    session.change(gain("in.0.gain", 9));
    await later(200);
    expect(device.state).toMatchObject({ odd: 5, "in.0.gain": 9 });
    expect(session.view).toMatchObject({ odd: { gain: 5 }, "in.0.gain": { gain: 9 } });
    expect(session.notice).toBeUndefined();
  });

  it("gives up when the device does not take a value, and shows what it holds", async () => {
    const { device, session } = await connect();
    device.odd = () => 1;
    session.change(gain("odd", 5));
    await later(500);
    expect(device.writes("odd")).toEqual([5]);
    expect(session.view["odd"]).toEqual({ gain: 1 });
    expect(session.notice?.code).toBe("not-writable");
    expect(session.pending).toBe(false);
  });
});

describe("undo", () => {
  it("takes a gesture back as one step, and forward again", async () => {
    const { device, session } = await connect();
    session.change(gain("in.1.gain", 5));
    for (const value of [1, 2, 3]) session.change(gain("in.0.gain", value), { gesture: "a" });
    session.undo();
    expect(session.view).toMatchObject({ "in.0.gain": { gain: 0 }, "in.1.gain": { gain: 5 } });
    session.redo();
    await later(100);
    expect(device.state).toMatchObject({ "in.0.gain": 3, "in.1.gain": 5 });
    session.undo();
    session.undo();
    expect(session.canUndo).toBe(false);
    session.change(gain("in.0.gain", 1));
    expect(session.canRedo).toBe(false);
  });

  it("brings back what a recall replaced", async () => {
    const { device, session } = await connect();
    session.change(gain("in.1.gain", 5));
    const done = session.operate({ kind: "recall", slot: 0 });
    expect(code(session.change(gain("in.0.gain", 1)))).toBe("busy");
    await later(200);
    expect(await done).toEqual({ ok: true });
    // the edit went out before the recall replaced it
    expect(device.writes("in.1.gain")).toEqual([5]);
    expect(session.view).toMatchObject({ "in.0.gain": { gain: -7 }, "in.1.gain": { gain: 0 } });
    session.undo();
    await later(200);
    expect(device.state).toMatchObject({ "in.0.gain": 0, "in.1.gain": 5 });
  });
});

describe("operations", () => {
  it("stores and reads the slot's new entry", async () => {
    const { session } = await connect();
    const done = session.operate({ kind: "store", slot: 0, name: "Show" });
    await later(100);
    expect(await done).toEqual({ ok: true });
    expect(session.presets).toEqual([{ empty: false, name: "Show" }]);
    expect(session.canUndo).toBe(false);
  });

  it("refuses what the driver does not offer", async () => {
    const { session } = await connect();
    const operation: Operation = { kind: "clearNotches", input: 0, scope: "all" };
    expect(code(await session.operate(operation))).toBe("unsupported-operation");
    expect(session.status).toBe("ready");
  });

  it("takes over the device's state on a refresh, after sending what was open", async () => {
    const { device, session } = await connect();
    device.state = { ...device.state, "in.0.gain": 12 };
    session.change(gain("in.1.gain", 5));
    session.refresh();
    expect(session.status).toBe("busy");
    await later(100);
    expect(session.view).toMatchObject({ "in.0.gain": { gain: 12 }, "in.1.gain": { gain: 5 } });
    expect(session.status).toBe("ready");
  });
});

describe("ownership", () => {
  it("keeps a reserved block for its owner until it is released", async () => {
    const { session } = await connect();
    expect(code(session.reserve(["in.0.gain"], "ring-out"))).toBe("ok");
    expect(code(session.reserve(["in.0.gain"], "other"))).toBe("reserved");
    expect(code(session.change(gain("in.0.gain", 1)))).toBe("reserved");
    expect(code(session.change(gain("in.0.gain", -3), { owner: "ring-out" }))).toBe("ok");
    expect(code(session.undo())).toBe("reserved");
    expect(code(await session.operate({ kind: "recall", slot: 0 }))).toBe("reserved");
    expect(code(session.refresh())).toBe("reserved");
    session.release("ring-out");
    expect(session.ownerOf("in.0.gain")).toBe(USER);
    expect(code(session.undo())).toBe("ok");
  });
});

describe("meters", () => {
  it("polls at the profile's interval, only when switched on", async () => {
    const { device, session } = await connect();
    const polls = () => device.log.filter((request) => request.kind === "poll").length;
    await later(1000);
    expect(polls()).toBe(0);
    session.setMetering(true);
    await later(1000);
    expect(polls()).toBeGreaterThanOrEqual(9);
    expect(polls()).toBeLessThanOrEqual(11);
    expect(session.meters.levels).toEqual([1, 2]);
    session.setMetering(false);
    const before = polls();
    await later(1000);
    expect(polls() - before).toBeLessThanOrEqual(1);
  });

  it("neither starve nor hold up a moving fader", async () => {
    const { device, session } = await connect();
    session.setMetering(true);
    await later(50);
    const from = device.log.length;
    for (let n = 0; n < 500; n += 1) {
      session.change(gain("in.0.gain", n % 40), { gesture: "a" });
      await later(10);
    }
    const kinds = device.log.slice(from).map((request) => request.kind);
    const polls = kinds.filter((kind) => kind === "poll").length;
    expect(polls).toBeGreaterThanOrEqual(3);
    expect(polls).toBeLessThan(kinds.length / 10);
  });
});

describe("a lost link", () => {
  it("is noticed while nothing is being asked", async () => {
    const { device, session } = await connect();
    let told = 0;
    session.subscribe(() => void (told += 1));
    device.pull();
    await later(1);
    expect(session.status).toBe("lost");
    expect(session.failure).toEqual({ kind: "lost", reason: "unplugged" });
    expect(told).toBeGreaterThan(0);
  });

  it("is told, and lets a reconnect begin, although the browser never finishes with the old link", async () => {
    const { device, session } = await connect();
    let told = 0;
    session.subscribe(() => void (told += session.status === "lost" ? 1 : 0));
    const goodbyes = vi.spyOn(device, "send");
    device.close = () => new Promise(() => {});
    device.pull();
    await later(6000);
    expect(told).toBeGreaterThan(0);
    expect(goodbyes).not.toHaveBeenCalled();
  });

  it("does not wait for good when the goodbye itself hangs", async () => {
    const { device, session } = await connect();
    let told = 0;
    session.subscribe(() => void (told += session.status === "lost" ? 1 : 0));
    device.send = () => new Promise(() => {});
    session.change(gain("in.0.gain", 1));
    await later(2000);
    expect(told).toBeGreaterThan(0);
    expect(device.open).toBe(false);
  });

  it("ends the session on a missing answer, settles a waiting operation and sends nothing more", async () => {
    const { device, session } = await connect();
    device.mute = true;
    session.change(gain("in.0.gain", 1));
    const done = session.operate({ kind: "recall", slot: 0 });
    await later(600);
    expect(code(await done)).toBe("ended");
    expect(session.status).toBe("lost");
    expect(session.failure?.kind).toBe("timeout");
    expect(device.log.slice(-2)).toEqual([{ kind: "set", path: "in.0.gain", value: 1 }, { kind: "bye" }]);
  });

  it("gives the unit its rest after the goodbye, but does not wait for one that is gone", async () => {
    const resting = { ...profile, timing: { ...profile.timing, restAfterGoodbyeMs: 1000 } };
    const open = async (device: Device) => {
      const opening = openSession({ profile: resting, driver, link: device });
      await later(100);
      const result = await opening;
      if (result.kind !== "open") throw new Error("refused");
      return result.session;
    };
    const device = new Device();
    const session = await open(device);
    let closed = false;
    void session.close().then(() => (closed = true));
    await later(900);
    expect([device.open, session.status, closed]).toEqual([false, "closed", false]);
    await later(200);
    expect(closed).toBe(true);

    const pulled = new Device();
    const lost = await open(pulled);
    pulled.pull();
    await later(1);
    expect(lost.status).toBe("lost");
  });

  it("is reopened as soon as the device is back, with its state read again", async () => {
    const back = new Device();
    back.state = { ...START, "in.0.gain": 8 };
    const silent = new Device();
    silent.mute = true;
    const attempts = [async () => undefined, async () => { throw new Error("port is busy"); }, async () => silent, async () => back];
    const trying = reconnect({ profile, driver, reopen: () => attempts.shift()?.() ?? Promise.resolve(undefined), signal: new AbortController().signal });
    await later(8000);
    const result = await trying;
    expect(result?.kind === "open" && result.session.view["in.0.gain"]).toEqual({ gain: 8 });
    expect(silent.open).toBe(false);
  });

  it("stops trying when called off", async () => {
    const stop = new AbortController();
    let attempts = 0;
    const trying = reconnect({ profile, driver, signal: stop.signal, reopen: async () => void (attempts += 1) as undefined });
    await later(5000);
    stop.abort();
    expect(await trying).toBeUndefined();
    const before = attempts;
    await later(5000);
    expect(attempts).toBe(before);
  });
});
