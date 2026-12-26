/**
 * One request, one answer, never two in flight — the session model both devices share.
 *
 * **Nothing is repeated.** An i2600 answer does not say which address it belongs to, so an answer that
 * arrives after its timeout would be taken for the next request's. The first failure therefore ends the
 * exchange: every later request is refused until a new link is opened.
 */

import type { Framer } from "../protocol/driver.ts";
import type { ProtocolError } from "../protocol/result.ts";
import type { Link } from "../transport/link.ts";

export type LinkFailure =
  | { readonly kind: "timeout"; readonly afterMs: number }
  | { readonly kind: "lost"; readonly reason: string }
  | { readonly kind: "protocol"; readonly error: ProtocolError }
  | { readonly kind: "unexpected-frame" };

export class ExchangeError extends Error {
  readonly failure: LinkFailure;
  constructor(failure: LinkFailure) {
    super(describeFailure(failure));
    this.failure = failure;
  }
}

function describeFailure(failure: LinkFailure): string {
  switch (failure.kind) {
    case "timeout":
      return `no answer within ${failure.afterMs} ms`;
    case "lost":
      return `link lost: ${failure.reason}`;
    case "protocol":
      return `${failure.error.code}: ${failure.error.message}`;
    case "unexpected-frame":
      return "the device sent a frame nobody asked for";
  }
}

export type { Framer };

export class Exchange<F> {
  readonly #link: Link;
  #waiting: { resolve: (frame: F) => void; reject: (error: ExchangeError) => void } | undefined;
  #failure: LinkFailure | undefined;
  /** Called once, also when nobody is waiting for an answer. */
  onFailure: () => void = () => {};

  constructor(link: Link, framer: Framer<F>) {
    this.#link = link;
    link.onLost((reason) => this.#fail({ kind: "lost", reason }));
    link.onData((chunk) => {
      const { frames, errors } = framer(chunk);
      for (const frame of frames) {
        const waiting = this.#waiting;
        if (waiting === undefined) {
          this.#fail({ kind: "unexpected-frame" });
          continue;
        }
        this.#waiting = undefined;
        waiting.resolve(frame);
      }
      const [error] = errors;
      if (error !== undefined) this.#fail({ kind: "protocol", error });
    });
  }

  get failure(): LinkFailure | undefined {
    return this.#failure;
  }

  async request(bytes: Uint8Array, timeoutMs: number): Promise<F> {
    if (this.#failure !== undefined) throw new ExchangeError(this.#failure);
    if (this.#waiting !== undefined) throw new Error("a request is already in flight");
    let timer: ReturnType<typeof setTimeout> | undefined;
    const answer = new Promise<F>((resolve, reject) => {
      this.#waiting = { resolve, reject };
      timer = setTimeout(() => this.#fail({ kind: "timeout", afterMs: timeoutMs }), timeoutMs);
    });
    // `send` may fail while the answer is already rejected; one handler sees whichever comes first
    this.#link.send(bytes).catch((error: unknown) => this.#fail({ kind: "lost", reason: String(error) }));
    try {
      return await answer;
    } finally {
      clearTimeout(timer);
    }
  }

  /** For a request the device does not answer, and for a goodbye after a failure. */
  async sendOnly(bytes: Uint8Array): Promise<void> {
    await this.#link.send(bytes);
  }

  #fail(failure: LinkFailure): void {
    const first = this.#failure === undefined;
    this.#failure ??= failure;
    const waiting = this.#waiting;
    this.#waiting = undefined;
    waiting?.reject(new ExchangeError(failure));
    if (first) this.onFailure();
  }
}
