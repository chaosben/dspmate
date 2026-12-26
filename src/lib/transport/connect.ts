/** Opens the transport a profile names. The only place that maps a transport's kind to its implementation. */

import type { Transport } from "../profiles/types.ts";
import type { Link } from "./link.ts";
import { openHid, reopenHid, webHidAvailable } from "./web-hid.ts";
import { openSerial, reopenSerial, webSerialAvailable, type UsbIds } from "./web-serial.ts";

const line = ({ baudRate, dataBits, stopBits, parity }: Extract<Transport, { kind: "serial" }>): SerialOptions =>
  ({ baudRate, dataBits, stopBits, parity, flowControl: "none" });

/**
 * `?anyport` in the address offers every serial port instead of the device's own adapter. For the bench: there the
 * way to the device leads through a virtual port, where the rig records the traffic.
 */
const adapter = (transport: Extract<Transport, { kind: "serial" }>): UsbIds | undefined =>
  new URLSearchParams(location.search).has("anyport") ? undefined : transport.usb;

export const transportAvailable = (transport: Transport): boolean => (transport.kind === "hid" ? webHidAvailable() : webSerialAvailable());

/** Asks the user for the device; must run inside a user gesture. */
export const openTransport = (transport: Transport): Promise<Link> =>
  transport.kind === "hid" ? openHid(transport) : openSerial(line(transport), adapter(transport));

/** Without asking, after a lost link; `undefined` when the browser has nothing to reopen. */
export async function reopenTransport(transport: Transport): Promise<Link | undefined> {
  return transport.kind === "hid" ? reopenHid(transport) : reopenSerial(line(transport), adapter(transport));
}
