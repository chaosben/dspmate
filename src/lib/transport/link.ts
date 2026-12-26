/**
 * The transport seam: bytes in, bytes out, loss — and nothing about what the bytes mean.
 * `session` works against this interface and never learns which transport is underneath.
 */

export interface Link {
  /** What the browser says about the opened port or device, for the test report. */
  readonly details: LinkDetails;
  /** Resolves when the bytes are handed to the browser, not when the device has acted on them. */
  send(bytes: Uint8Array): Promise<void>;
  /** One listener. A chunk is one read or one HID report — never a frame boundary. */
  onData(listener: (chunk: Uint8Array) => void): void;
  /** Called once when the link is lost from outside; not after `close()`. */
  onLost(listener: (reason: string) => void): void;
  close(): Promise<void>;
}

export type LinkDetails = Readonly<Record<string, string | number | readonly unknown[]>>;

/**
 * Waits until `step` has ended, well or badly, but no longer than `ms`. For cleaning up behind a device that may be
 * gone: the browser can leave a write or a close to an unplugged device pending for good.
 */
export async function settled(step: Promise<unknown>, ms: number): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const patience = new Promise<void>((resolve) => (timer = setTimeout(resolve, ms)));
  await Promise.race([step.then(() => {}, () => {}), patience]);
  clearTimeout(timer);
}

/** The user closed the browser's device picker. Expected, not an error. */
export class PickerCancelled extends Error {}

/** A picker rejects with `NotFoundError` when it is dismissed. */
export function isPickerDismissal(error: unknown): boolean {
  return error instanceof DOMException && error.name === "NotFoundError";
}
