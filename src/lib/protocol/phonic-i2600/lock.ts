/**
 * PHONIC i2600 — the two locks and the password (parameters.md, *Password and system lock*, *LOCK*).
 *
 * Over the serial link the unit does not check its password; the manufacturer's tool does, and so does this driver. The digits are
 * read for the comparison alone, only when the system lock is set, and leave this module as yes or no.
 */

import type { Dialogue, LockState } from "../driver.ts";
import { fail, ok } from "../result.ts";
import type { Answer } from "./driver.ts";
import type { Request } from "./requests.ts";

/** The tool reads eight bytes from here at every connect; the two lock flags are the last of them. */
const LOCK_BLOCK = 0x0010;
export const SYSTEM_LOCK = 0x0016;
export const PANEL_LOCK = 0x0017;
export const PASSWORD_BASE = 0x0018;
const PASSWORD_LENGTH = 6;
const READ_COUNT = 8;

/** `raw = digit + 1`; `undefined`: not six digits. */
export const passwordBytes = (password: string): Uint8Array | undefined =>
  /^[0-9]{6}$/.test(password) ? Uint8Array.from(password, (digit) => Number(digit) + 1) : undefined;

/** Requests whose bytes or answers must not get into an error, and from there into a report. */
export const isSecret = (request: Request): boolean =>
  (request.kind === "read" || request.kind === "writeByte") && request.address >= PASSWORD_BASE && request.address < PASSWORD_BASE + PASSWORD_LENGTH;

export function* readLock(): Dialogue<Request, Answer, LockState> {
  const reply = yield { kind: "read", address: LOCK_BLOCK, count: READ_COUNT };
  if (reply.kind !== "data") return fail("answer-unexpected", "the lock was asked for");
  return ok({ unit: reply.bytes[SYSTEM_LOCK - LOCK_BLOCK] === 1, panel: reply.bytes[PANEL_LOCK - LOCK_BLOCK] === 1 });
}

export function* passwordFits(password: string): Dialogue<Request, Answer, boolean> {
  const wanted = passwordBytes(password);
  if (wanted === undefined) return fail("field-out-of-range", "the password must be six digits");
  const reply = yield { kind: "read", address: PASSWORD_BASE, count: READ_COUNT };
  if (reply.kind !== "data") return fail("answer-unexpected", "the unit's password was asked for");
  return ok(wanted.every((byte, n) => reply.bytes[n] === byte));
}
