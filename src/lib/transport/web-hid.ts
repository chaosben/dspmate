/**
 * WebHID transport. Which report ID and usage page a device uses is read from the descriptor the
 * browser hands out and goes into `details` — for the DSP 206 neither was ever recorded.
 */

import { PickerCancelled, isPickerDismissal, type Link } from "./link.ts";

export const webHidAvailable = (): boolean => "hid" in navigator;

interface ReportShape {
  readonly direction: "input" | "output" | "feature";
  readonly reportId: number;
  readonly bytes: number;
}

function reportShapes(collection: HIDCollectionInfo): ReportShape[] {
  const shapes = (direction: ReportShape["direction"], reports: readonly HIDReportInfo[] | undefined): ReportShape[] =>
    (reports ?? []).map((report) => ({
      direction,
      reportId: report.reportId ?? 0,
      bytes: (report.items ?? []).reduce((bits, item) => bits + (item.reportSize ?? 0) * (item.reportCount ?? 0), 0) / 8,
    }));
  return [
    ...shapes("input", collection.inputReports),
    ...shapes("output", collection.outputReports),
    ...shapes("feature", collection.featureReports),
  ];
}

/** Asks the user for the device and opens it. Must run inside a user gesture. */
export async function openHid(filter: { vendorId: number; productId: number }): Promise<Link> {
  let devices: HIDDevice[];
  try {
    devices = await navigator.hid.requestDevice({ filters: [filter] });
  } catch (error) {
    if (isPickerDismissal(error)) throw new PickerCancelled();
    throw error;
  }
  if (devices.length === 0) throw new PickerCancelled();
  return attach(devices);
}

/** Opens a device the user has already allowed, without asking; `undefined` when none is plugged in. */
export async function reopenHid(filter: { vendorId: number; productId: number }): Promise<Link | undefined> {
  const devices = (await navigator.hid.getDevices()).filter((device) => device.vendorId === filter.vendorId && device.productId === filter.productId);
  return devices.length === 0 ? undefined : attach(devices);
}

async function attach(devices: readonly HIDDevice[]): Promise<Link> {
  // One physical device may come back as several interfaces: take the one that can be written to.
  const candidates = devices.map((device) => ({
    device,
    output: device.collections.flatMap(reportShapes).find((report) => report.direction === "output"),
  }));
  const usable = candidates.find((candidate) => candidate.output !== undefined);
  if (usable?.output === undefined) {
    throw new Error("the browser offers this HID device without an output report — its interface is probably blocked");
  }
  const { device, output } = usable;
  if (!device.opened) await device.open();

  let onData: (chunk: Uint8Array) => void = () => {};
  let onLost: (reason: string) => void = () => {};
  const receive = (event: HIDInputReportEvent): void => {
    const { buffer, byteOffset, byteLength } = event.data;
    onData(new Uint8Array(buffer, byteOffset, byteLength).slice());
  };
  const disconnected = (event: HIDConnectionEvent): void => {
    if (event.device === device) onLost("the USB device was disconnected");
  };
  device.addEventListener("inputreport", receive);
  navigator.hid.addEventListener("disconnect", disconnected);

  return {
    details: {
      transport: "web-hid",
      productName: device.productName,
      vendorId: device.vendorId,
      productId: device.productId,
      interfacesOffered: devices.length,
      collections: device.collections.map((collection) => ({
        usagePage: collection.usagePage,
        usage: collection.usage,
        reports: reportShapes(collection),
      })),
    },
    send: (bytes) => device.sendReport(output.reportId, new Uint8Array(bytes)),
    onData: (listener) => void (onData = listener),
    onLost: (listener) => void (onLost = listener),
    async close() {
      device.removeEventListener("inputreport", receive);
      navigator.hid.removeEventListener("disconnect", disconnected);
      await device.close();
    },
  };
}
