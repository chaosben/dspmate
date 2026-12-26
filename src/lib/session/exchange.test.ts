import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { replayLink } from "../transport/replay.ts";
import { Exchange, ExchangeError, type Framer } from "./exchange.ts";

// one byte is one frame; ff is a broken one
const framer: Framer<number> = (chunk) => ({
  frames: [...chunk].filter((byte) => byte !== 0xff),
  errors: chunk.includes(0xff) ? [{ code: "checksum-mismatch", message: "broken" }] : [],
});
const bytes = (...values: number[]): Uint8Array => new Uint8Array(values);
const setup = (answer: readonly Uint8Array[]) => {
  const link = replayLink([{ request: bytes(1), answer }], (request) => String(request[0]));
  return { link, exchange: new Exchange(link, framer) };
};
const failureOf = async (promise: Promise<unknown>) => {
  const error = await promise.then(() => undefined, (reason: unknown) => reason);
  if (!(error instanceof ExchangeError)) throw new Error(`expected an ExchangeError, got ${String(error)}`);
  return error.failure.kind;
};

describe("Exchange", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it("returns the answer to a request", async () => {
    expect(await setup([bytes(7)]).exchange.request(bytes(1), 100)).toBe(7);
  });
  it("times out and then refuses every later request without sending it", async () => {
    const { link, exchange } = setup([bytes(7)]);
    const failure = failureOf(exchange.request(bytes(2), 100));
    await vi.advanceTimersByTimeAsync(100);
    expect(await failure).toBe("timeout");
    expect(await failureOf(exchange.request(bytes(1), 100))).toBe("timeout");
    expect(link.sent).toHaveLength(1);
  });
  it("fails the waiting request when the link is lost", async () => {
    const { link, exchange } = setup([]);
    const failure = failureOf(exchange.request(bytes(1), 100));
    link.lose("cable");
    expect(await failure).toBe("lost");
  });
  it("fails on a broken frame", async () => {
    expect(await failureOf(setup([bytes(0xff)]).exchange.request(bytes(1), 100))).toBe("protocol");
  });
  it("does not take a surplus frame for the next answer", async () => {
    const { exchange } = setup([bytes(7, 8)]);
    expect(await exchange.request(bytes(1), 100)).toBe(7);
    expect(await failureOf(exchange.request(bytes(1), 100))).toBe("unexpected-frame");
  });
  it("refuses a second request while one is in flight", async () => {
    const { exchange } = setup([bytes(7)]);
    const first = exchange.request(bytes(1), 100);
    await expect(exchange.request(bytes(1), 100)).rejects.toThrow("in flight");
    expect(await first).toBe(7);
  });
});
