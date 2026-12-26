/**
 * Golden tests for the DSP 206 answers: one frame per answer shape, cut from the capture and line
 * cited beside it, read together with the request it answers (frames.md, "Command table"). Captures
 * are not part of this repository.
 */

import { describe, expect, it } from "vitest";
import { formatHex, parseHex } from "../hex.ts";
import { decodeReport } from "./frame.ts";
import { toReport, type Request } from "./commands.ts";
import { decodeAnswer, type Answer } from "./answers.ts";

function answer(request: Request, hex: string): Answer {
  const frame = decodeReport(toReport(parseHex(hex)));
  if (!frame.ok) throw new Error(frame.error.message);
  const result = decodeAnswer(request, frame.value);
  if (!result.ok) throw new Error(result.error.message);
  return result.value;
}

const text = (bytes: Uint8Array): string => String.fromCharCode(...bytes);

describe("answers of the connect sequence (2026-09-28_03_connect_handshake)", () => {
  it("10 → 19, carried raw — line 10", () => {
    expect(answer({ kind: "connect" }, "10 02 01 00 02 10 19 10 03 0b")).toEqual({ kind: "connect", value: 0x19 });
  });

  it("13 → model and firmware `DSP206 V0104P` — line 12", () => {
    const a = answer({ kind: "identify" }, "10 02 01 00 0e 13 44 53 50 32 30 36 20 56 30 31 30 34 50 10 03 4d");
    expect(a).toEqual({ kind: "identity", text: "DSP206 V0104P" });
  });

  it("2c → unlocked, PTS off, Time 9999, Now 0 — line 14", () => {
    const a = answer({ kind: "lockState" }, "10 02 01 00 07 2c 00 27 0f 00 00 00 10 03 03");
    expect(a).toEqual({ kind: "lockState", locked: false, pts: { enabled: false, time: 9999, now: 0 } });
  });

  it("22 → no user slot stored — line 16", () => {
    const a = answer({ kind: "storeFlags" }, "10 02 01 00 15 22 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 10 03 37");
    expect(a.kind === "storeFlags" && a.stored.some(Boolean)).toBe(false);
  });

  it("14 → current preset 00 — line 18", () => {
    expect(answer({ kind: "currentPreset" }, "10 02 01 00 02 14 00 10 03 16")).toEqual({ kind: "currentPreset", slot: 0 });
  });

  it("29 00 → U01 is named `Default Preset` — line 20", () => {
    const a = answer({ kind: "presetName", slot: 0 }, "10 02 01 00 10 29 00 44 65 66 61 75 6c 74 20 50 72 65 73 65 74 10 03 77");
    expect(a.kind === "presetName" && [a.slot, text(a.name)]).toEqual([0, "Default Preset"]);
  });

  it("27 00 → 24 00 + 50 bytes, block 0 of the image — line 60", () => {
    const a = answer(
      { kind: "imageBlock", block: 0 },
      "10 02 01 00 34 24 00 ff 00 44 65 66 61 75 6c 74 20 50 72 65 73 65 74 49 6e 41 00 00 00 00 00 00 00 63 00 63 " +
        "00 00 00 78 00 78 00 78 00 78 00 78 00 78 00 78 00 78 00 78 00 10 03 bf",
    );
    expect(a.kind === "imageBlock" && [a.block, a.bytes.length, text(a.bytes.subarray(2, 16))]).toEqual([0, 50, "Default Preset"]);
  });

  it("12 → the bare acknowledgement 01 — line 98", () => {
    expect(answer({ kind: "endConnect" }, "10 02 01 00 01 01 10 03 00")).toEqual({ kind: "ack" });
  });
});

describe("answers with state", () => {
  it("22 → U19 and U20 stored (ff) after the store into U19 — 2026-10-01_264, line 92", () => {
    const a = answer({ kind: "storeFlags" }, "10 02 01 00 15 22 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 ff ff 10 03 37");
    expect(a.kind === "storeFlags" && a.stored.flatMap((on, k) => (on ? [k + 1] : []))).toEqual([19, 20]);
  });

  it("14 → 13 = U19 after that store — 2026-10-01_264, line 94", () => {
    expect(answer({ kind: "currentPreset" }, "10 02 01 00 02 14 13 10 03 05")).toEqual({ kind: "currentPreset", slot: 0x13 });
  });

  it("2c → locked, last byte 01, after the Download's reboot — 2026-10-01_310, line 14", () => {
    const a = answer({ kind: "lockState" }, "10 02 01 00 07 2c 00 27 0f 00 00 01 10 03 02");
    expect(a.kind === "lockState" && a.locked).toBe(true);
  });

  it("2c → PTS on, Now 1 after one power-on — 2026-10-02_144, line 18", () => {
    const a = answer({ kind: "lockState" }, "10 02 01 00 07 2c 01 27 0f 00 01 01 10 03 02");
    expect(a).toEqual({ kind: "lockState", locked: true, pts: { enabled: true, time: 9999, now: 1 } });
  });

  it("2c → PTS expired, Now = Time = 2 — 2026-10-02_154, line 18", () => {
    const a = answer({ kind: "lockState" }, "10 02 01 00 07 2c 01 00 02 00 02 01 10 03 2b");
    expect(a).toEqual({ kind: "lockState", locked: true, pts: { enabled: true, time: 2, now: 2 } });
  });

  it("2c → PTS off and Now 0 after 2e, the unit lock still set — 2026-10-02_169, line 28", () => {
    const a = answer({ kind: "lockState" }, "10 02 01 00 07 2c 00 27 0f 00 00 01 10 03 02");
    expect(a).toEqual({ kind: "lockState", locked: true, pts: { enabled: false, time: 9999, now: 0 } });
  });

  it("2c → PTS still on, Now 0 after a 2e in the expired state — 2026-10-02_196, line 48", () => {
    const a = answer({ kind: "lockState" }, "10 02 01 00 07 2c 01 27 0f 00 00 01 10 03 03");
    expect(a).toEqual({ kind: "lockState", locked: true, pts: { enabled: true, time: 9999, now: 0 } });
  });

  it("2d 01 → the PTS password accepted, the selector repeated — 2026-10-02_156, line 27", () => {
    const unlock: Request = { kind: "unlock", selector: 1, password: new TextEncoder().encode("0000") };
    expect(answer(unlock, "10 02 01 00 03 2d 01 01 10 03 2e")).toEqual({ kind: "unlock", accepted: true });
  });

  it("2d → accepted (01) for 1234 — 2026-10-01_312, line 25", () => {
    const unlock: Request = { kind: "unlock", selector: 0, password: new TextEncoder().encode("1234") };
    expect(answer(unlock, "10 02 01 00 03 2d 00 01 10 03 2f")).toEqual({ kind: "unlock", accepted: true });
  });

  it("2d → rejected (00) for the old 1234 once 2f set 5678 — 2026-10-02_17, line 29", () => {
    const unlock: Request = { kind: "unlock", selector: 0, password: new TextEncoder().encode("1234") };
    expect(answer(unlock, "10 02 01 00 03 2d 00 00 10 03 2e")).toEqual({ kind: "unlock", accepted: false });
  });

  it("2d → rejected (00) for 0000, the device's one refusal — 2026-10-01_328, line 25", () => {
    const unlock: Request = { kind: "unlock", selector: 0, password: new TextEncoder().encode("0000") };
    expect(answer(unlock, "10 02 01 00 03 2d 00 00 10 03 2e")).toEqual({ kind: "unlock", accepted: false });
  });

  it("26 → 01 with 00 and the name echoed — 2026-09-29_64, line 107", () => {
    const storeName: Request = { kind: "storeName", name: new TextEncoder().encode("STORE TEST    ") };
    const a = answer(storeName, "10 02 01 00 10 01 00 53 54 4f 52 45 20 54 45 53 54 20 20 20 20 10 03 78");
    expect(a.kind === "storeNameEcho" && [a.slot, text(a.name)]).toEqual([0, "STORE TEST    "]);
  });

  it("26 → 01 with 13 first when U19 was the current preset — 2026-10-01_387, line 108", () => {
    const storeName: Request = { kind: "storeName", name: new TextEncoder().encode("Default Preset") };
    const a = answer(storeName, "10 02 01 00 10 01 13 44 65 66 61 75 6c 74 20 50 72 65 73 65 74 10 03 4c");
    expect(a.kind === "storeNameEcho" && [a.slot, text(a.name)]).toEqual([0x13, "Default Preset"]);
  });

  it("40 → Out6's limit bit (byte 43 = 20) while its limiter acts — 2026-10-01_09, line 133", () => {
    const a = answer(
      { kind: "poll" },
      "10 02 01 00 27 40 ad 36 00 16 37 43 00 00 00 00 00 00 ad 36 95 16 37 42 ac 36 ff 16 37 87 ad 36 95 bf 35 93 " +
        "00 00 00 00 00 00 00 20 10 03 07",
    );
    expect(a.kind === "poll" && [a.poll.limitFlags, a.poll.words.Out6]).toEqual([0x20, 0x35bf]);
  });
});

describe("answers of the tool files (2026-10-01_295, _298)", () => {
  it("19 → the 18-byte device record — 2026-10-01_295, line 107", () => {
    const a = answer(
      { kind: "recordRead", selector: parseHex("00 00 12") },
      "10 02 01 00 13 19 01 00 19 30 30 30 30 00 00 27 0f 00 01 31 32 33 34 01 10 03 3e",
    );
    expect(a.kind === "record" && formatHex(a.record)).toBe("01 00 19 30 30 30 30 00 00 27 0f 00 01 31 32 33 34 01");
  });

  it("19 → bytes 13…16 are the unlock password: 5678 after 2f 5678 — 2026-10-02_21, line 111", () => {
    const a = answer(
      { kind: "recordRead", selector: parseHex("00 00 12") },
      "10 02 01 00 13 19 01 00 19 30 30 30 30 00 00 27 0f 00 01 35 36 37 38 01 10 03 36",
    );
    expect(a.kind === "record" && text(a.password)).toBe("5678");
  });

  it("19 → 1234 again after 2f 1234, every other byte as before — 2026-10-02_28, line 166", () => {
    const a = answer(
      { kind: "recordRead", selector: parseHex("00 00 12") },
      "10 02 01 00 13 19 01 00 19 30 30 30 30 00 00 27 0f 00 01 31 32 33 34 01 10 03 3e",
    );
    expect(a.kind === "record" && [text(a.password), formatHex(a.record)]).toEqual(["1234", "01 00 19 30 30 30 30 00 00 27 0f 00 01 31 32 33 34 01"]);
  });

  it("19 → the PTS fields: on, Time 9999, Now 0 — 2026-10-02_142, line 170", () => {
    const a = answer(
      { kind: "recordRead", selector: parseHex("00 00 12") },
      "10 02 01 00 13 19 01 00 19 30 30 30 30 00 00 27 0f 01 01 31 32 33 34 01 10 03 3f",
    );
    expect(a.kind === "record" && [text(a.pts.password), a.pts.now, a.pts.time, a.pts.enabled]).toEqual(["0000", 0, 9999, true]);
  });

  it("19 → Time 9998 after 2e, PTS off — 2026-10-02_128, line 111", () => {
    const a = answer(
      { kind: "recordRead", selector: parseHex("00 00 12") },
      "10 02 01 00 13 19 01 00 19 30 30 30 30 00 00 27 0e 00 01 31 32 33 34 01 10 03 3f",
    );
    expect(a.kind === "record" && [a.pts.time, a.pts.enabled]).toEqual([9998, false]);
  });

  it("19 → Now 1 stored after one power-on with PTS on — 2026-10-02_184, line 109", () => {
    const a = answer(
      { kind: "recordRead", selector: parseHex("00 00 12") },
      "10 02 01 00 13 19 01 00 19 30 30 30 30 00 01 00 02 01 01 31 32 33 34 01 10 03 14",
    );
    expect(a.kind === "record" && [a.pts.now, a.pts.time, a.pts.enabled]).toEqual([1, 2, true]);
  });

  it("19 → still Now 1 after the expiring power-on, while 2c says 2 — 2026-10-02_190, line 110", () => {
    const a = answer(
      { kind: "recordRead", selector: parseHex("00 00 12") },
      "10 02 01 00 13 19 01 00 19 30 30 30 30 00 01 00 02 01 01 31 32 33 34 01 10 03 14",
    );
    expect(a.kind === "record" && a.pts.now).toBe(1);
  });

  it("28 00 → 28 00 + 50 bytes of the selected slot, store flag ff — 2026-10-01_295, line 111", () => {
    const a = answer(
      { kind: "slotBlock", block: 0 },
      "10 02 01 00 34 28 00 ff ff 44 65 66 61 75 6c 74 20 50 72 65 73 65 74 49 6e 41 00 00 00 00 00 00 00 63 00 63 " +
        "00 00 00 78 00 78 00 78 00 78 00 78 00 78 00 78 00 78 00 78 00 10 03 4c",
    );
    expect(a.kind === "slotBlock" && [a.block, a.bytes[1]]).toEqual([0, 0xff]);
  });

  it("25 00 … → 25 00, the block number echoed — 2026-10-01_298, line 125", () => {
    const slotWrite: Request = { kind: "slotWrite", block: 0, slot: 18, bytes: new Uint8Array(50) };
    expect(answer(slotWrite, "10 02 01 00 02 25 00 10 03 27")).toEqual({ kind: "slotWrite", block: 0 });
  });
});

describe("an answer that does not fit its request is refused", () => {
  const refuse = (request: Request, hex: string): string | undefined => {
    const frame = decodeReport(toReport(parseHex(hex)));
    if (!frame.ok) throw new Error(frame.error.message);
    const result = decodeAnswer(request, frame.value);
    return result.ok ? undefined : result.error.code;
  };

  it("a write answered by anything but 01", () => {
    expect(refuse({ kind: "gain", channel: 2, raw: 281 }, "10 02 01 00 02 14 00 10 03 16")).toBe("answer-unexpected");
  });

  it("a preset name for another slot than asked", () => {
    expect(refuse({ kind: "presetName", slot: 1 }, "10 02 01 00 10 29 00 44 65 66 61 75 6c 74 20 50 72 65 73 65 74 10 03 77")).toBe(
      "answer-unexpected",
    );
  });

  it("an answer to a request the device never answers (reboot)", () => {
    expect(refuse({ kind: "reboot" }, "10 02 01 00 01 01 10 03 00")).toBe("answer-unexpected");
  });
});
