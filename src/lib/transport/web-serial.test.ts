import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openSerial, reopenSerial } from "./web-serial.ts";

const OPTIONS: SerialOptions = { baudRate: 9600 };
const USB = { vendorId: 0x1a86, productId: 0x7523 };
const never = <T>(): Promise<T> => new Promise<T>(() => {});

/** A port whose adapter can be pulled. As in Chrome, closing its writer then never settles. */
class StandInPort {
  open = vi.fn(async () => {});
  close = vi.fn(async () => {});
  releaseWriter = vi.fn();
  #failRead: (error: Error) => void = () => {};
  #pulled = false;
  readonly readable = {
    getReader: () => ({
      read: () => new Promise((_, reject) => (this.#failRead = reject)),
      cancel: async () => {
        if (this.#pulled) throw new TypeError("released");
        this.#failRead(new Error("cancelled"));
      },
      releaseLock: () => {},
    }),
  };
  readonly writable = {
    getWriter: () => ({
      write: () => (this.#pulled ? never() : Promise.resolve()),
      close: () => (this.#pulled ? never() : Promise.resolve()),
      abort: () => (this.#pulled ? never() : Promise.resolve()),
      releaseLock: this.releaseWriter,
    }),
  };
  getInfo = () => ({ usbVendorId: USB.vendorId, usbProductId: USB.productId });
  pull(): void {
    this.#pulled = true;
    this.#failRead(new Error("The device has been lost."));
  }
}

let offered: StandInPort[] = [];
beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("navigator", { serial: { requestPort: async () => offered[0], getPorts: async () => offered } });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("a pulled adapter", () => {
  it("is reported, and its port is closed although the writer never finishes", async () => {
    const port = new StandInPort();
    offered = [port];
    const link = await openSerial(OPTIONS, USB);
    const lost = vi.fn();
    link.onLost(lost);
    port.pull();
    await vi.advanceTimersByTimeAsync(0);
    expect(lost).toHaveBeenCalledOnce();

    const closed = link.close();
    await vi.advanceTimersByTimeAsync(3000);
    await closed;
    expect(port.releaseWriter).toHaveBeenCalled();
    expect(port.close).toHaveBeenCalledOnce();
  });

  it("is opened again as the new port the browser then offers", async () => {
    offered = [];
    expect(await reopenSerial(OPTIONS, USB)).toBeUndefined();
    const port = new StandInPort();
    offered = [port];
    expect(await reopenSerial(OPTIONS, USB)).toBeDefined();
    expect(port.open).toHaveBeenCalledOnce();
  });

  it("is recognized by its ids when the user chose among all ports", async () => {
    offered = [new StandInPort()];
    await openSerial(OPTIONS);
    const again = new StandInPort();
    offered = [again];
    expect(await reopenSerial(OPTIONS, undefined)).toBeDefined();
    expect(again.open).toHaveBeenCalledOnce();
  });

  it("is not guessed among several", async () => {
    offered = [new StandInPort(), new StandInPort()];
    await expect(reopenSerial(OPTIONS, USB)).rejects.toThrow("2 matching ports");
  });
});
