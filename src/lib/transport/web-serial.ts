/** Web Serial transport. Line settings come from the caller — they are device facts. */

import { PickerCancelled, isPickerDismissal, settled, type Link } from "./link.ts";

export const webSerialAvailable = (): boolean => "serial" in navigator;

/** For each step of closing a port. */
const CLOSE_PATIENCE_MS = 1000;

export interface UsbIds {
  readonly vendorId: number;
  readonly productId: number;
}

/** The port the user picked last: without an adapter to look for, the one to reopen. */
let picked: SerialPort | undefined;

/** Asks the user for a port and opens it. Must run inside a user gesture. `usb` narrows the browser's list. */
export async function openSerial(options: SerialOptions, usb?: UsbIds): Promise<Link> {
  let port: SerialPort;
  try {
    port = await navigator.serial.requestPort(usb === undefined ? {} : { filters: [{ usbVendorId: usb.vendorId, usbProductId: usb.productId }] });
  } catch (error) {
    if (isPickerDismissal(error)) throw new PickerCancelled();
    throw error;
  }
  picked = port;
  return attach(port, options);
}

/**
 * Opens a port the user has already allowed, without asking. `undefined` when there is none; with more than
 * one it is not guessed. Chrome on Windows keeps the permission by the device's instance id, which for an adapter without a serial
 * number may depend on the USB socket.
 */
export async function reopenSerial(options: SerialOptions, usb: UsbIds | undefined): Promise<Link | undefined> {
  const wanted = usb ?? adapterOf(picked);
  const matching = (await navigator.serial.getPorts()).filter((port) => {
    // an adapter plugged in again is a new object to the page; a virtual port stays the same one
    if (wanted === undefined) return port === picked;
    const offered = adapterOf(port);
    return offered?.vendorId === wanted.vendorId && offered.productId === wanted.productId;
  });
  const [port, ...others] = matching;
  if (others.length > 0) throw new Error(`the browser offers ${matching.length} matching ports`);
  return port === undefined ? undefined : attach(port, options);
}

function adapterOf(port: SerialPort | undefined): UsbIds | undefined {
  const { usbVendorId, usbProductId } = port?.getInfo() ?? {};
  return usbVendorId === undefined || usbProductId === undefined ? undefined : { vendorId: usbVendorId, productId: usbProductId };
}

async function attach(port: SerialPort, options: SerialOptions): Promise<Link> {
  await port.open(options);
  const { readable, writable } = port;
  if (readable === null || writable === null) {
    await port.close();
    throw new Error("the port opened without a readable or writable stream");
  }
  const reader = readable.getReader();
  const writer = writable.getWriter();

  let onData: (chunk: Uint8Array) => void = () => {};
  let onLost: (reason: string) => void = () => {};
  let closing = false;
  let lost = false;

  const reading = (async () => {
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        onData(value);
      }
      lost = true;
      if (!closing) onLost("the serial stream ended");
    } catch (error) {
      lost = true;
      if (!closing) onLost(String(error));
    } finally {
      reader.releaseLock();
    }
  })();

  const { usbVendorId, usbProductId } = port.getInfo();
  return {
    details: {
      transport: "web-serial",
      baudRate: options.baudRate,
      usbVendorId: usbVendorId ?? "not reported",
      usbProductId: usbProductId ?? "not reported",
    },
    send: (bytes) => writer.write(new Uint8Array(bytes)),
    onData: (listener) => void (onData = listener),
    onLost: (listener) => void (onLost = listener),
    async close() {
      if (closing) return;
      closing = true;
      const gone = lost;
      if (!gone) {
        await settled(reader.cancel(), CLOSE_PATIENCE_MS);
        await settled(reading, CLOSE_PATIENCE_MS);
      }
      // closing the writer waits for the bytes to leave, which an unplugged adapter never reports
      await settled(gone ? writer.abort() : writer.close(), CLOSE_PATIENCE_MS);
      writer.releaseLock();
      await settled(port.close(), CLOSE_PATIENCE_MS);
    },
  };
}
