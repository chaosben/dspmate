/**
 * A link that answers from recorded exchanges — for tests, later for the demo mode. A request that was
 * never recorded stays unanswered, as an unplugged device would leave it, and is kept in `unknown`.
 */

import type { Link } from "./link.ts";

export interface Exchange {
  readonly request: Uint8Array;
  /** The chunks in which the answer arrived; empty for a request the device does not answer. */
  readonly answer: readonly Uint8Array[];
}

export interface ReplayLink extends Link {
  /** Every request sent, in order. */
  readonly sent: readonly Uint8Array[];
  readonly unknown: readonly Uint8Array[];
  /** Simulates a pulled cable. */
  lose(reason: string): void;
}

/** `keyOf` reduces a request to what identifies it — a HID report's padding does not. */
export function replayLink(exchanges: readonly Exchange[], keyOf: (request: Uint8Array) => string): ReplayLink {
  const answers = new Map(exchanges.map((exchange) => [keyOf(exchange.request), exchange.answer]));
  const sent: Uint8Array[] = [];
  const unknown: Uint8Array[] = [];
  let onData: (chunk: Uint8Array) => void = () => {};
  let onLost: (reason: string) => void = () => {};
  let open = true;
  return {
    details: { transport: "replay" },
    sent,
    unknown,
    async send(bytes) {
      if (!open) throw new Error("the replay link is closed");
      sent.push(bytes.slice());
      const answer = answers.get(keyOf(bytes));
      if (answer === undefined) {
        unknown.push(bytes.slice());
        return;
      }
      queueMicrotask(() => {
        for (const chunk of answer) if (open) onData(chunk);
      });
    },
    onData: (listener) => void (onData = listener),
    onLost: (listener) => void (onLost = listener),
    async close() {
      open = false;
    },
    lose(reason) {
      open = false;
      onLost(reason);
    },
  };
}
