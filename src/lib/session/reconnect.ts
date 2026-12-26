/**
 * After a lost link: opens the device again without asking the user, until it works or is called off. The
 * new session reads the whole state; edits the old one had not sent are gone.
 */

import type { Link } from "../transport/link.ts";
import { openSession, type OpenRequest, type OpenResult } from "./device-session.ts";

export interface ReconnectRequest extends Omit<OpenRequest, "link"> {
  /** `undefined`: the device is not there yet. */
  readonly reopen: () => Promise<Link | undefined>;
  readonly signal: AbortSignal;
  readonly pauseMs?: number;
  /** After each attempt that failed: why, or `undefined` when the browser does not offer the device. */
  readonly onFailed?: (reason: string | undefined) => void;
}

/** `undefined` when called off. A refusal, e.g. a lock, is an answer and ends the attempts. */
export async function reconnect({ reopen, signal, pauseMs = 2000, onFailed, ...request }: ReconnectRequest): Promise<OpenResult | undefined> {
  while (!signal.aborted) {
    const result = await attempt(request, reopen, onFailed);
    if (result !== undefined) {
      if (!signal.aborted) return result;
      if (result.kind === "open") await result.session.close();
      return undefined;
    }
    await pause(pauseMs, signal);
  }
  return undefined;
}

async function attempt(request: Omit<OpenRequest, "link">, reopen: () => Promise<Link | undefined>, onFailed: ReconnectRequest["onFailed"]): Promise<OpenResult | undefined> {
  try {
    const link = await reopen();
    if (link !== undefined) return await openSession({ ...request, link });
    onFailed?.(undefined);
    return undefined;
  } catch (error) {
    // a port still held by the old connection, a late answer to it, a unit still starting up
    onFailed?.(String(error));
    return undefined;
  }
}

function pause(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const done = (): void => {
      clearTimeout(timer);
      signal.removeEventListener("abort", done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal.addEventListener("abort", done);
  });
}
