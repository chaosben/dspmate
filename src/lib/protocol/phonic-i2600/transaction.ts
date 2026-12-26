/**
 * PHONIC i2600 — interpreting a response, which is only possible together with its request.
 *
 * Source: protocol/README.md, "Session model" `[verified]`.
 *
 * Two facts shape this whole module:
 *
 *   1. **The response carries no address of its own.** It *is* the request frame with the first `n`
 *      payload bytes overwritten by the read data. Only the pairing says what was read — which is
 *      why nothing here takes a response on its own.
 *   2. **The bytes after the data are the request's own tail, not data.** For a 1-byte read the
 *      response still shows the request's address-low and count byte. Reading a fixed-width payload
 *      here silently invents values; `data` below is `count` bytes long and no more.
 *
 * The exchange is strictly synchronous — one request, one response, never two in flight, and no
 * unsolicited frame in 2648 transactions. Pairing therefore comes from the interleaved order, never
 * from index-aligned per-direction lists.
 */

import { bytesEqual, formatHex } from "../hex.ts";
import { fail, ok, type ProtocolErrorCode, type Result } from "../result.ts";
import {
  CHANNEL_OUTPUT_BASE,
  FEEDBACK_CLEAR_SCOPE,
  FEEDBACK_TYPE,
  GEQ_BAND_COUNT,
  PEQ_BAND_COUNT_INPUT,
  PEQ_BAND_COUNT_OUTPUT,
  POLL_SELECTORS,
  READ_MAX_COUNT,
  SUB_HARMONICS_FILTER,
  SUB_HARMONICS_SUBPARAM,
  commandName,
} from "./commands.ts";
import { PAYLOAD_LENGTH, type Frame } from "./frame.ts";
import { meterWords } from "./meter.ts";
import {
  COMP_ATTACK,
  COMP_KNEE,
  COMP_MAKEUP,
  COMP_RATIO,
  COMP_RELEASE,
  COMP_THRESHOLD,
  CROSSOVER_Q,
  DELAY_COARSE,
  DELAY_FINE_MAX,
  FEEDBACK_LIFT_AFTER,
  FEEDBACK_NOTCH_FIX_MAX,
  FEEDBACK_SENSITIVITY,
  GEQ_BAND_GAIN,
  INPUT_GAIN,
  INPUT_SOURCE_LABELS,
  LIMITER_AMP,
  LIMITER_ATTACK,
  LIMITER_RELEASE,
  NOISE_GATE_THRESHOLD,
  OUTPUT_GAIN,
  PEQ_FREQUENCY,
  PEQ_Q,
  rawToDelayMs,
  rawToPhysical,
  rawToTableValue,
  SUB_HARMONICS_MIX,
  TONE_GENERATOR_FREQUENCY,
  TONE_GENERATOR_LEVEL,
  type AffineScaling,
} from "./scaling.ts";

export interface MeterReading {
  readonly channel: number;
  /** The raw count. `0` means no signal — see meterRawToDb. */
  readonly raw: number;
}

export type Transaction =
  /** The device writes `0x12` into a payload the request had at `0x00`, so this is a real answer. */
  | { readonly kind: "hello"; readonly answer: number }
  | {
      readonly kind: "read";
      readonly address: number;
      readonly count: number;
      /** Exactly `count` bytes — a view into the response frame. */
      readonly data: Uint8Array;
    }
  | {
      readonly kind: "poll";
      readonly base: number;
      readonly levels: readonly MeterReading[];
      /** Per output 1…6: its compressor or its limiter is reducing the level. The device does not say which. */
      readonly acting: readonly boolean[];
      /** Per channel 0…7, inputs first: it is driven into clipping. */
      readonly clipping: readonly boolean[];
    }
  | {
      readonly kind: "set-mute";
      readonly channel: number;
      readonly muted: boolean;
      /** The response is the request echoed back verbatim; that echo is the ACK. */
      readonly acknowledged: boolean;
    }
  | {
      readonly kind: "set-geq-band";
      readonly channel: number;
      /** 0-based: `0` is band 1 at 25 Hz. */
      readonly band: number;
      readonly raw: number;
      readonly dB: number;
      readonly acknowledged: boolean;
    }
  | {
      readonly kind: "set-peq-band";
      readonly channel: number;
      /** 0-based. Inputs have 7 bands, outputs 4. */
      readonly band: number;
      /** Raw filter type, `0x00`…`0x05` (frames.md); raw because the legal subset is per strip. */
      readonly type: number;
      readonly frequencyHz: number;
      readonly q: number;
      readonly dB: number;
      /** Payload offset 2, `Bypass Filter`: `1` = bypassed (2026-09-26_19, read at output `+0x30`). */
      readonly bypassed: boolean;
      readonly acknowledged: boolean;
    }
  | {
      readonly kind: "set-gain";
      readonly channel: number;
      /** 16-bit, big-endian, split across payload bytes 5 and 7. */
      readonly raw: number;
      readonly dB: number;
      /** Payload byte 6 — `false` = Normal, `true` = Invert. Settled 2026-09-06, was H12. */
      readonly inverted: boolean;
      readonly acknowledged: boolean;
    }
  | {
      readonly kind: "set-delay";
      readonly channel: number;
      /** Payload bytes 5-6, 16-bit big-endian, milliseconds. */
      readonly coarse: number;
      /** Payload byte 7, about 20.8 µs per count. See DELAY_FINE_MS for why "about". */
      readonly fine: number;
      readonly ms: number;
      readonly acknowledged: boolean;
    }
  | {
      readonly kind: "set-output-source";
      readonly channel: number;
      /** `0` = InA, `1` = InB, `2` = InA+InB. One-hot per destination. */
      readonly source: number;
      readonly acknowledged: boolean;
    }
  | {
      readonly kind: "set-eq-mode";
      readonly channel: number;
      /** `0` = GEQ 15 Bands, `1` = PEQ 7 Bands. */
      readonly mode: number;
      readonly acknowledged: boolean;
    }
  | {
      readonly kind: "set-compressor";
      readonly channel: number;
      readonly thresholdDbu: number;
      readonly ratio: number;
      readonly kneePercent: number;
      readonly releaseS: number;
      /** A table value (`COMP_ATTACK`), so `undefined` for a raw index the ladder has no row for. */
      readonly attackMs: number | undefined;
      readonly acknowledged: boolean;
    }
  | {
      readonly kind: "set-compressor-makeup";
      readonly channel: number;
      readonly dB: number;
      readonly acknowledged: boolean;
    }
  | {
      readonly kind: "set-limiter";
      readonly channel: number;
      readonly attackMs: number;
      readonly releaseS: number;
      readonly amplitudeDb: number;
      readonly acknowledged: boolean;
    }
  | {
      readonly kind: "set-crossover";
      readonly channel: number;
      /** Which of the channel's two filters — `0x00` = HPF, `0x01` = LPF. */
      readonly filter: number;
      /** Raw index into the twelve filter types. `0x00` = Bypass. */
      readonly type: number;
      readonly frequency1Hz: number;
      readonly q1: number;
      readonly frequency2Hz: number;
      readonly acknowledged: boolean;
    }
  | {
      readonly kind: "set-eq-bypass";
      /** The channel the tool named. Redundant: the mask carries both channels' state. */
      readonly channel: number;
      /** Bit 0 = input A, bit 1 = input B. Set = bypassed. */
      readonly mask: number;
      readonly acknowledged: boolean;
    }
  /** `0x19`. Cell 2's Q of the filter the *next* `0x04` addresses; carries no channel of its own. */
  | { readonly kind: "set-crossover-cell-q"; readonly q: number; readonly acknowledged: boolean }
  | {
      readonly kind: "set-noise-gate";
      readonly channel: number;
      readonly bypassed: boolean;
      readonly thresholdDbu: number;
      /** Raw — the ladder's rows are unknown, so there is no physical value. */
      readonly releaseRaw: number;
      readonly attackRaw: number;
      readonly acknowledged: boolean;
    }
  | {
      readonly kind: "set-agc";
      readonly channel: number;
      /** Which pair of fields — see `AGC_GROUP`. */
      readonly group: number;
      readonly value1Raw: number;
      readonly value2Raw: number;
      readonly acknowledged: boolean;
    }
  | {
      readonly kind: "set-sub-fbk-selector";
      readonly channel: number;
      /** `0x00` = feedback eliminator, `0x01` = sub-harmonics. */
      readonly selector: number;
      readonly acknowledged: boolean;
    }
  | {
      readonly kind: "set-feedback-eliminator";
      readonly channel: number;
      readonly active: boolean;
      /** `FIX Notch Filter`, `0…6`. */
      readonly notchFix: number;
      /** `Fbk Type` as its list index — `0` Speech, `1` Low Music, `2` Mid Music, `3` High Music. */
      readonly type: number;
      readonly liveLift: boolean;
      /** `Lift After` as its dropdown index; `liftAfterSeconds` is the same value on the ladder. */
      readonly liftAfterIndex: number;
      readonly liftAfterSeconds: number;
      readonly acknowledged: boolean;
    }
  | {
      readonly kind: "clear-feedback-notches";
      readonly channel: number;
      /** `false` = live notches only, `true` = live and fixed. */
      readonly includingFixed: boolean;
      readonly acknowledged: boolean;
    }
  | {
      readonly kind: "set-feedback-sensitivity";
      readonly channel: number;
      /** Displayed `1…10`, one per `Fbk Type` preset — the wire carries these minus one. */
      readonly speech: number;
      readonly lowMusic: number;
      readonly midMusic: number;
      readonly highMusic: number;
      readonly acknowledged: boolean;
    }
  | {
      readonly kind: "set-sub-harmonics";
      readonly channel: number;
      /** Which group the user touched: `0` mix or bypass, `1` filter. Values travel either way. */
      readonly subparam: number;
      readonly bypassed: boolean;
      readonly mixPercent: number;
      /** `0` = 24-36 Hz, `1` = 36-56 Hz. */
      readonly filter: number;
      readonly acknowledged: boolean;
    }
  | {
      /**
       * `0x18` — a raw block write. **Not a parameter**: it carries `count` bytes at an address, and
       * a block can hold parts of several unrelated parameters. Decoded as bytes on purpose; giving
       * it a parameter reading here would require the memory map to be complete, and it is not.
       */
      readonly kind: "write-memory";
      readonly address: number;
      readonly count: number;
      /** Exactly `count` bytes — a view into the request frame, as `read`'s data is into the response. */
      readonly data: Uint8Array;
      readonly acknowledged: boolean;
    }
  | {
      /** `0x1b` — recall preset; the device loads the slot into the working image. */
      readonly kind: "recall-preset";
      readonly index: number;
      readonly acknowledged: boolean;
    }
  | {
      /** `0x11` — one byte to one address; `Copy IN` uses it for the source's unselected EQ block, `LOCK` for `0x0017`. */
      readonly kind: "write-byte";
      readonly address: number;
      readonly value: number;
      readonly acknowledged: boolean;
    }
  | {
      /** `0x21` — all-zero payload, always after the last `0x18` of a download. Meaning unknown. */
      readonly kind: "unknown-21";
      readonly acknowledged: boolean;
    }
  | {
      /** `0x20` — four per tone generator write, carrying a 16-bit value that has never moved. */
      readonly kind: "unknown-20";
      readonly value: number;
      readonly acknowledged: boolean;
    }
  | {
      readonly kind: "set-tone-generator";
      /** 0-based index into `TONE_GENERATOR_FREQUENCY`, the GEQ centre ladder. */
      readonly frequencyIndex: number;
      readonly frequencyHz: number;
      readonly levelDb: number;
      readonly acknowledged: boolean;
    }
  | {
      readonly kind: "set-input-source";
      /** `0x00` in every observed frame — the tool never addresses input B with this command. */
      readonly channel: number;
      readonly source: number;
      /** The tool's own spelling, from `INPUT_SOURCE_LABELS`. */
      readonly label: string;
      readonly acknowledged: boolean;
    }
  | {
      /**
       * `0x15`. Device-global, no channel byte — and **setting `stereo` destroys input B's
       * parameters**: the device copies input A onto it, and switching back does not restore them
       * (2026-09-13_22…_25). Anything acting on this has to confirm it like a preset store.
       */
      readonly kind: "set-input-mode";
      readonly stereo: boolean;
      readonly acknowledged: boolean;
    }
  | {
      /**
       * `0x53` — the query the tool runs while the input source is `Digital AES/EBU`. The device
       * fills the last three payload bytes; what they mean is `unknown`, so they are handed back
       * raw rather than named.
       */
      readonly kind: "digital-input-query";
      /** `0x03` in the repeating poll, `0x00` in the one check before accepting Digital AES/EBU. */
      readonly selector: number;
      readonly answer: Uint8Array;
    }
  /** `0x0f`, all-zero payload. The tool saying goodbye; the device echoes it back. */
  | { readonly kind: "disconnect"; readonly acknowledged: boolean };

/** The subset of error codes `outOfRange` can raise. */
type DynamicsErrorCode = Extract<ProtocolErrorCode, `${string}-out-of-range`>;

/** Largest crossover filter type the tool offers: `0x0b` = `Custom -24`. */
const CROSSOVER_TYPE_MAX = 0x0b;

/** Highest AGC group byte ever sent: `0x05`, the compression ratio (2026-09-08_16). */
const AGC_GROUP_MAX = 0x05;

/**
 * Range-checks raw bytes against their laws, returning the first failure.
 *
 * A raw value outside a measured range is not a byte to be shrugged at: it means either the law is
 * wrong or the frame is not what it is taken for. Both are findings, so it fails rather than
 * converting.
 */
function outOfRange(
  request: Frame,
  checks: readonly (readonly [DynamicsErrorCode, number, AffineScaling])[],
): Result<Transaction> | undefined {
  for (const [name, raw, scaling] of checks) {
    if (raw < scaling.rawMin || raw > scaling.rawMax) {
      const what = name.slice(0, -"-out-of-range".length).replace("-", " ");
      return fail(
        name,
        `${what} was raw ${raw}; only ${scaling.rawMin}…${scaling.rawMax} has been observed and ` +
          `the scaling is not defined outside it: ${formatHex(request.bytes)}`,
        request.bytes,
      );
    }
  }
  return undefined;
}

/** Big-endian, request payload bytes 0…1. Read command only — elsewhere it would be an invention. */
export function readAddress(request: Frame): number {
  return ((request.payload[0] ?? 0) << 8) | (request.payload[1] ?? 0);
}

/** Request payload byte 2. */
export function readCount(request: Frame): number {
  return request.payload[2] ?? 0;
}

/** Request payload byte 0 of a poll: the base channel index of the four levels answered. */
export function pollBase(request: Frame): number {
  return request.payload[0] ?? 0;
}

/**
 * Interprets a request/response pair. The request is what gives the response its meaning, so both
 * are required and the pairing has to be established by the caller from the interleaved order.
 */
export function decodeTransaction(request: Frame, response: Frame): Result<Transaction> {
  if (response.command !== request.command) {
    return fail(
      "command-mismatch",
      `request command 0x${request.command.toString(16).padStart(2, "0")} answered with ` +
        `0x${response.command.toString(16).padStart(2, "0")}: ${formatHex(response.bytes)}`,
      response.bytes,
    );
  }

  const name = commandName(request.command);
  if (name === undefined) {
    return fail(
      "unknown-command",
      `command 0x${request.command.toString(16).padStart(2, "0")} has never been captured — ` +
        `it is not interpreted here (${formatHex(request.bytes)})`,
      request.bytes,
    );
  }

  switch (name) {
    case "hello":
      return ok({ kind: "hello", answer: response.payload[0] ?? 0 });

    case "read": {
      const count = readCount(request);
      if (count < 1 || count > READ_MAX_COUNT) {
        return fail(
          "read-count-out-of-range",
          `a read takes 1…${READ_MAX_COUNT} bytes, the request asks for ${count}: ` +
            `${formatHex(request.bytes)}`,
          request.bytes,
        );
      }
      return ok({
        kind: "read",
        address: readAddress(request),
        count,
        // Only `count` bytes. What follows them in the response is the request's untouched tail.
        data: response.payload.subarray(0, count),
      });
    }

    case "poll": {
      const base = pollBase(request);
      if (!POLL_SELECTORS.some((selector) => selector === base)) {
        return fail(
          "poll-selector-unknown",
          `poll selector 0x${base.toString(16).padStart(2, "0")} was never captured — only ` +
            `${POLL_SELECTORS.map((selector) => `0x${selector.toString(16).padStart(2, "0")}`).join(" / ")} ` +
            `are known to return channels base…base+3`,
          request.bytes,
        );
      }
      const levels = meterWords(response.payload).map((raw, offset) => ({ channel: base + offset, raw }));
      // Both flag bytes cover the whole unit, whichever four channels were asked for.
      const flags = (byte: number, count: number): boolean[] => Array.from({ length: count }, (_, n) => (byte & (1 << n)) !== 0);
      return ok({ kind: "poll", base, levels, acting: flags(response.sender, 6), clipping: flags(response.unknown, 8) });
    }

    case "setEqBand": {
      // One command writes a GEQ band and a PEQ band. Which one a frame is cannot be read off the
      // command byte — it depends on the input's `Sel EQ`, which is not in this frame. The
      // discriminator used here is the frequency field: a GEQ write leaves payload bytes 3…6 zero
      // because a GEQ band has no type, frequency or Q, and a PEQ frequency can never be zero (the
      // documented minimum is 20 Hz). That is an inference from the layout, not an observed effect.
      const frequencyHz = ((request.payload[4] ?? 0) << 8) | (request.payload[5] ?? 0);
      const band = request.payload[1] ?? 0;
      const raw = request.payload[PAYLOAD_LENGTH - 1] ?? 0;
      const acknowledged = bytesEqual(response.bytes, request.bytes);

      if (frequencyHz === 0) {
        if (band >= GEQ_BAND_COUNT) {
          return fail(
            "geq-band-out-of-range",
            `the band index byte was ${band}; this device has ${GEQ_BAND_COUNT} GEQ bands: ` +
              `${formatHex(request.bytes)}`,
            request.bytes,
          );
        }
        if (raw > GEQ_BAND_GAIN.rawMax) {
          return fail(
            "geq-value-out-of-range",
            `the GEQ value byte was ${raw}; only ${GEQ_BAND_GAIN.rawMin}…${GEQ_BAND_GAIN.rawMax} has ` +
              `been observed, and the scaling is not defined outside it: ${formatHex(request.bytes)}`,
            request.bytes,
          );
        }
        return ok({
          kind: "set-geq-band",
          channel: request.payload[0] ?? 0,
          band,
          raw,
          dB: rawToPhysical(GEQ_BAND_GAIN, raw),
          acknowledged,
        });
      }

      const channel = request.payload[0] ?? 0;
      const bandCount = channel < CHANNEL_OUTPUT_BASE ? PEQ_BAND_COUNT_INPUT : PEQ_BAND_COUNT_OUTPUT;
      if (band >= bandCount) {
        return fail(
          "peq-band-out-of-range",
          `the band index byte was ${band}; channel ${channel} has ${bandCount} PEQ bands: ` +
            `${formatHex(request.bytes)}`,
          request.bytes,
        );
      }
      if (frequencyHz < PEQ_FREQUENCY.rawMin || frequencyHz > PEQ_FREQUENCY.rawMax) {
        return fail(
          "peq-frequency-out-of-range",
          `the frequency field was ${frequencyHz} Hz; only ` +
            `${PEQ_FREQUENCY.rawMin}…${PEQ_FREQUENCY.rawMax} Hz has been observed: ` +
            `${formatHex(request.bytes)}`,
          request.bytes,
        );
      }
      const bypassRaw = request.payload[2] ?? 0;
      if (bypassRaw > 1) {
        return fail(
          "peq-bypass-out-of-range",
          `the band bypass byte was ${bypassRaw}; only 0 and 1 have been observed: ${formatHex(request.bytes)}`,
          request.bytes,
        );
      }
      const qRaw = request.payload[6] ?? 0;
      if (qRaw > PEQ_Q.rawMax) {
        return fail(
          "peq-q-out-of-range",
          `the Q byte was ${qRaw}; only ${PEQ_Q.rawMin}…${PEQ_Q.rawMax} has been observed: ` +
            `${formatHex(request.bytes)}`,
          request.bytes,
        );
      }
      if (raw > GEQ_BAND_GAIN.rawMax) {
        return fail(
          "geq-value-out-of-range",
          `the PEQ gain byte was ${raw}; only ${GEQ_BAND_GAIN.rawMin}…${GEQ_BAND_GAIN.rawMax} has ` +
            `been observed: ${formatHex(request.bytes)}`,
          request.bytes,
        );
      }
      return ok({
        kind: "set-peq-band",
        channel,
        band,
        type: request.payload[3] ?? 0,
        frequencyHz,
        q: rawToPhysical(PEQ_Q, qRaw),
        dB: rawToPhysical(GEQ_BAND_GAIN, raw),
        bypassed: bypassRaw === 1,
        acknowledged,
      });
    }

    case "setGain": {
      // 16-bit big-endian, but not contiguous: byte 6 sits between the halves and is the polarity.
      // That was H12, open until 2026-09-06_03 sent the gain unchanged with byte 6 = 01.
      const channel = request.payload[0] ?? 0;
      const scaling = channel < CHANNEL_OUTPUT_BASE ? INPUT_GAIN : OUTPUT_GAIN;
      const raw = ((request.payload[5] ?? 0) << 8) | (request.payload[PAYLOAD_LENGTH - 1] ?? 0);
      if (raw > OUTPUT_GAIN.rawMax) {
        return fail(
          "output-gain-out-of-range",
          `the gain value was ${raw}; only ${OUTPUT_GAIN.rawMin}…${OUTPUT_GAIN.rawMax} has been ` +
            `observed, and the scaling is not defined outside it: ${formatHex(request.bytes)}`,
          request.bytes,
        );
      }
      return ok({
        kind: "set-gain",
        channel,
        raw,
        // The law is shared; only the documented range differs, so the physical value is the same
        // arithmetic either way and the range check above uses the wider of the two deliberately —
        // refusing an input frame the tool actually sent would be the decoder inventing a limit.
        dB: rawToPhysical(scaling, raw),
        inverted: (request.payload[6] ?? 0) !== 0,
        acknowledged: bytesEqual(response.bytes, request.bytes),
      });
    }

    case "setDelay": {
      const coarse = ((request.payload[5] ?? 0) << 8) | (request.payload[6] ?? 0);
      const fine = request.payload[PAYLOAD_LENGTH - 1] ?? 0;
      if (coarse > DELAY_COARSE.rawMax || fine > DELAY_FINE_MAX) {
        return fail(
          "delay-out-of-range",
          `the delay fields were ${coarse} ms + ${fine} fine; only up to ` +
            `${DELAY_COARSE.rawMax} + ${DELAY_FINE_MAX} has been observed: ${formatHex(request.bytes)}`,
          request.bytes,
        );
      }
      return ok({
        kind: "set-delay",
        channel: request.payload[0] ?? 0,
        coarse,
        fine,
        ms: rawToDelayMs(coarse, fine),
        acknowledged: bytesEqual(response.bytes, request.bytes),
      });
    }

    case "setSource": {
      // One command, two meanings, chosen by the channel kind — which is why this branch splits
      // before it range-checks. Reading the input form's value against the matrix enum would have
      // called `0x03` (Tone Generator) an out-of-range matrix source.
      const channel = request.payload[0] ?? 0;
      const source = request.payload[PAYLOAD_LENGTH - 1] ?? 0;
      if (channel >= CHANNEL_OUTPUT_BASE) {
        if (source > 2) {
          return fail(
            "output-source-unknown",
            `the source byte was 0x${source.toString(16).padStart(2, "0")}; only 0x00 (InA), 0x01 ` +
              `(InB) and 0x02 (InA+InB) have been observed: ${formatHex(request.bytes)}`,
            request.bytes,
          );
        }
        return ok({
          kind: "set-output-source",
          channel,
          source,
          acknowledged: bytesEqual(response.bytes, request.bytes),
        });
      }
      if (source >= INPUT_SOURCE_LABELS.length) {
        return fail(
          "input-source-unknown",
          `the input source byte was 0x${source.toString(16).padStart(2, "0")}; only ` +
            `0x00…0x0${INPUT_SOURCE_LABELS.length - 1} have been observed: ` +
            `${formatHex(request.bytes)}`,
          request.bytes,
        );
      }
      return ok({
        kind: "set-input-source",
        channel,
        source,
        label: INPUT_SOURCE_LABELS[source] ?? "",
        acknowledged: bytesEqual(response.bytes, request.bytes),
      });
    }

    case "setInputMode": {
      const mode = request.payload[0] ?? 0;
      if (mode > 1) {
        return fail(
          "input-mode-unknown",
          `the input mode byte was 0x${mode.toString(16).padStart(2, "0")}; only 0x00 (Dual Mono) ` +
            `and 0x01 (Stereo) have been observed: ${formatHex(request.bytes)}`,
          request.bytes,
        );
      }
      return ok({
        kind: "set-input-mode",
        stereo: mode === 1,
        acknowledged: bytesEqual(response.bytes, request.bytes),
      });
    }

    case "setEqMode": {
      const mode = request.payload[PAYLOAD_LENGTH - 1] ?? 0;
      if (mode > 1) {
        return fail(
          "eq-mode-unknown",
          `the Sel EQ byte was 0x${mode.toString(16).padStart(2, "0")}; only 0x00 (GEQ 15 Bands) ` +
            `and 0x01 (PEQ 7 Bands) have been observed: ${formatHex(request.bytes)}`,
          request.bytes,
        );
      }
      return ok({
        kind: "set-eq-mode",
        channel: request.payload[0] ?? 0,
        mode,
        acknowledged: bytesEqual(response.bytes, request.bytes),
      });
    }

    case "setCompressor": {
      // Five parameters in one frame. Every raw byte is range-checked against its own law rather
      // than waved through: a value outside a measured range means the law is wrong, not the byte.
      const raw = (index: number): number => request.payload[index] ?? 0;
      const out = outOfRange(request, [
        ["compressor-threshold-out-of-range", raw(3), COMP_THRESHOLD],
        ["compressor-ratio-out-of-range", raw(4), COMP_RATIO],
        ["compressor-knee-out-of-range", raw(5), COMP_KNEE],
        ["compressor-release-out-of-range", raw(6), COMP_RELEASE],
      ]);
      if (out !== undefined) return out;
      return ok({
        kind: "set-compressor",
        channel: raw(0),
        thresholdDbu: rawToPhysical(COMP_THRESHOLD, raw(3)),
        ratio: rawToPhysical(COMP_RATIO, raw(4)),
        kneePercent: rawToPhysical(COMP_KNEE, raw(5)),
        releaseS: rawToPhysical(COMP_RELEASE, raw(6)),
        // `undefined` rather than a fabricated number: the ladder has 30 rows and nothing between.
        attackMs: rawToTableValue(COMP_ATTACK, raw(PAYLOAD_LENGTH - 1)),
        acknowledged: bytesEqual(response.bytes, request.bytes),
      });
    }

    case "setCompressorMakeup": {
      const value = request.payload[PAYLOAD_LENGTH - 1] ?? 0;
      const out = outOfRange(request, [["compressor-makeup-out-of-range", value, COMP_MAKEUP]]);
      if (out !== undefined) return out;
      return ok({
        kind: "set-compressor-makeup",
        channel: request.payload[0] ?? 0,
        dB: rawToPhysical(COMP_MAKEUP, value),
        acknowledged: bytesEqual(response.bytes, request.bytes),
      });
    }

    case "setLimiter": {
      const raw = (index: number): number => request.payload[index] ?? 0;
      const out = outOfRange(request, [
        ["limiter-attack-out-of-range", raw(5), LIMITER_ATTACK],
        ["limiter-release-out-of-range", raw(6), LIMITER_RELEASE],
        ["limiter-amplitude-out-of-range", raw(PAYLOAD_LENGTH - 1), LIMITER_AMP],
      ]);
      if (out !== undefined) return out;
      return ok({
        kind: "set-limiter",
        channel: raw(0),
        attackMs: rawToPhysical(LIMITER_ATTACK, raw(5)),
        releaseS: rawToPhysical(LIMITER_RELEASE, raw(6)),
        amplitudeDb: rawToPhysical(LIMITER_AMP, raw(PAYLOAD_LENGTH - 1)),
        acknowledged: bytesEqual(response.bytes, request.bytes),
      });
    }

    case "setCrossover": {
      const raw = (index: number): number => request.payload[index] ?? 0;
      const type = raw(4);
      if (type > CROSSOVER_TYPE_MAX) {
        return fail(
          "crossover-type-unknown",
          `the filter type byte was 0x${type.toString(16).padStart(2, "0")}; the tool offers ` +
            `0x00…0x${CROSSOVER_TYPE_MAX.toString(16).padStart(2, "0")}: ${formatHex(request.bytes)}`,
          request.bytes,
        );
      }
      const filter = raw(1);
      if (filter !== 0 && filter !== 1) {
        return fail(
          "crossover-filter-unknown",
          `the HPF/LPF selector byte was 0x${filter.toString(16).padStart(2, "0")}; only 0x00 (HPF) ` +
            `and 0x01 (LPF) have been observed: ${formatHex(request.bytes)}`,
          request.bytes,
        );
      }
      return ok({
        kind: "set-crossover",
        channel: raw(0),
        filter,
        type,
        frequency1Hz: (raw(2) << 8) | raw(3),
        q1: rawToPhysical(CROSSOVER_Q, raw(5)),
        frequency2Hz: (raw(6) << 8) | raw(PAYLOAD_LENGTH - 1),
        acknowledged: bytesEqual(response.bytes, request.bytes),
      });
    }

    case "setEqBypass": {
      // Payload byte 1 is a bitmask over all eight channels, bit n = channel n — the inputs'
      // `EQ Byp` (2026-09-08_03, _04) and the outputs' `EQ Bypass` (2026-09-27_02…_04). Every byte
      // value is a mask, so there is nothing left to refuse.
      const mask = request.payload[1] ?? 0;
      return ok({
        kind: "set-eq-bypass",
        channel: request.payload[0] ?? 0,
        mask,
        acknowledged: bytesEqual(response.bytes, request.bytes),
      });
    }

    case "setCrossoverCellQ":
      return ok({
        kind: "set-crossover-cell-q",
        q: rawToPhysical(CROSSOVER_Q, request.payload[0] ?? 0),
        acknowledged: bytesEqual(response.bytes, request.bytes),
      });

    case "setNoiseGate": {
      const raw = (index: number): number => request.payload[index] ?? 0;
      const bypass = raw(4);
      if (bypass !== 0 && bypass !== 1) {
        return fail(
          "noise-gate-bypass-unknown",
          `the noise gate bypass byte was 0x${bypass.toString(16).padStart(2, "0")}; only 0x00 and ` +
            `0x01 have been observed: ${formatHex(request.bytes)}`,
          request.bytes,
        );
      }
      return ok({
        kind: "set-noise-gate",
        channel: raw(0),
        bypassed: bypass === 1,
        thresholdDbu: rawToPhysical(NOISE_GATE_THRESHOLD, raw(5)),
        releaseRaw: raw(6),
        attackRaw: raw(PAYLOAD_LENGTH - 1),
        acknowledged: bytesEqual(response.bytes, request.bytes),
      });
    }

    case "setAgc": {
      const raw = (index: number): number => request.payload[index] ?? 0;
      const group = raw(1);
      if (group > AGC_GROUP_MAX) {
        return fail(
          "agc-group-unknown",
          `the AGC group byte was 0x${group.toString(16).padStart(2, "0")}; only 0x00…` +
            `0x${AGC_GROUP_MAX.toString(16).padStart(2, "0")} have been observed: ${formatHex(request.bytes)}`,
          request.bytes,
        );
      }
      return ok({
        kind: "set-agc",
        channel: raw(0),
        group,
        value1Raw: raw(6),
        value2Raw: raw(PAYLOAD_LENGTH - 1),
        acknowledged: bytesEqual(response.bytes, request.bytes),
      });
    }

    case "setSubFbkSelector": {
      const selector = request.payload[PAYLOAD_LENGTH - 1] ?? 0;
      if (selector !== 0 && selector !== 1) {
        return fail(
          "sub-fbk-selector-unknown",
          `the FBK/SUB selector byte was 0x${selector.toString(16).padStart(2, "0")}; only 0x00 ` +
            `(feedback eliminator) and 0x01 (sub-harmonics) have been observed: ${formatHex(request.bytes)}`,
          request.bytes,
        );
      }
      return ok({
        kind: "set-sub-fbk-selector",
        channel: request.payload[0] ?? 0,
        selector,
        acknowledged: bytesEqual(response.bytes, request.bytes),
      });
    }

    case "setFeedbackEliminator": {
      const active = request.payload[3] ?? 0;
      if (active !== 0 && active !== 1) {
        return fail(
          "feedback-eliminator-active-unknown",
          `the feedback eliminator active byte was 0x${active.toString(16).padStart(2, "0")}; only ` +
            `0x00 and 0x01 have been observed: ${formatHex(request.bytes)}`,
          request.bytes,
        );
      }
      const notchFix = request.payload[4] ?? 0;
      if (notchFix > FEEDBACK_NOTCH_FIX_MAX) {
        return fail(
          "feedback-notch-fix-out-of-range",
          `FIX Notch Filter was ${notchFix}; the tool offers 0…${FEEDBACK_NOTCH_FIX_MAX}: ${formatHex(request.bytes)}`,
          request.bytes,
        );
      }
      const type = request.payload[5] ?? 0;
      if (type > FEEDBACK_TYPE.highMusic) {
        return fail(
          "feedback-type-unknown",
          `the Fbk Type byte was 0x${type.toString(16).padStart(2, "0")}; the tool offers four ` +
            `presets, 0x00…0x03: ${formatHex(request.bytes)}`,
          request.bytes,
        );
      }
      const liveLift = request.payload[6] ?? 0;
      if (liveLift !== 0 && liveLift !== 1) {
        return fail(
          "feedback-live-lift-unknown",
          `the Enable Live Lift byte was 0x${liveLift.toString(16).padStart(2, "0")}; only 0x00 and ` +
            `0x01 have been observed: ${formatHex(request.bytes)}`,
          request.bytes,
        );
      }
      const liftAfterIndex = request.payload[PAYLOAD_LENGTH - 1] ?? 0;
      const liftAfterSeconds = rawToTableValue(FEEDBACK_LIFT_AFTER, liftAfterIndex);
      if (liftAfterSeconds === undefined) {
        return fail(
          "feedback-lift-after-unknown",
          `the Lift After index was ${liftAfterIndex}; the tool's dropdown has ` +
            `${FEEDBACK_LIFT_AFTER.values.length} entries: ${formatHex(request.bytes)}`,
          request.bytes,
        );
      }
      return ok({
        kind: "set-feedback-eliminator",
        channel: request.payload[0] ?? 0,
        active: active === 1,
        notchFix,
        type,
        liveLift: liveLift === 1,
        liftAfterIndex,
        liftAfterSeconds,
        acknowledged: bytesEqual(response.bytes, request.bytes),
      });
    }

    case "clearFeedbackNotches": {
      const scope = request.payload[1] ?? 0;
      if (scope !== FEEDBACK_CLEAR_SCOPE.live && scope !== FEEDBACK_CLEAR_SCOPE.liveAndFixed) {
        return fail(
          "feedback-clear-scope-unknown",
          `the clear scope byte was 0x${scope.toString(16).padStart(2, "0")}; only 0x00 (live) and ` +
            `0x01 (live and fixed) have been observed: ${formatHex(request.bytes)}`,
          request.bytes,
        );
      }
      return ok({
        kind: "clear-feedback-notches",
        channel: request.payload[0] ?? 0,
        includingFixed: scope === FEEDBACK_CLEAR_SCOPE.liveAndFixed,
        acknowledged: bytesEqual(response.bytes, request.bytes),
      });
    }

    case "setFeedbackSensitivity": {
      const offsets = [4, 5, 6, PAYLOAD_LENGTH - 1] as const;
      const displayed: number[] = [];
      for (const offset of offsets) {
        const value = request.payload[offset] ?? 0;
        if (value < FEEDBACK_SENSITIVITY.rawMin || value > FEEDBACK_SENSITIVITY.rawMax) {
          return fail(
            "feedback-sensitivity-out-of-range",
            `a sensitivity byte was 0x${value.toString(16).padStart(2, "0")}; the observed range is ` +
              `${FEEDBACK_SENSITIVITY.rawMin}…${FEEDBACK_SENSITIVITY.rawMax} (displayed 1…10): ` +
              `${formatHex(request.bytes)}`,
            request.bytes,
          );
        }
        displayed.push(rawToPhysical(FEEDBACK_SENSITIVITY, value));
      }
      return ok({
        kind: "set-feedback-sensitivity",
        channel: request.payload[0] ?? 0,
        speech: displayed[0] ?? 0,
        lowMusic: displayed[1] ?? 0,
        midMusic: displayed[2] ?? 0,
        highMusic: displayed[3] ?? 0,
        acknowledged: bytesEqual(response.bytes, request.bytes),
      });
    }

    case "setSubHarmonics": {
      const subparam = request.payload[1] ?? 0;
      if (subparam !== SUB_HARMONICS_SUBPARAM.mixOrBypass && subparam !== SUB_HARMONICS_SUBPARAM.filter) {
        return fail(
          "sub-harmonics-subparam-unknown",
          `the sub-harmonics sub-parameter id was 0x${subparam.toString(16).padStart(2, "0")}; only ` +
            `0x00 (mix or bypass) and 0x01 (filter) have been observed: ${formatHex(request.bytes)}`,
          request.bytes,
        );
      }
      const bypassed = request.payload[5] ?? 0;
      if (bypassed !== 0 && bypassed !== 1) {
        return fail(
          "sub-harmonics-bypass-unknown",
          `the sub-harmonics bypass byte was 0x${bypassed.toString(16).padStart(2, "0")}; only 0x00 ` +
            `and 0x01 have been observed: ${formatHex(request.bytes)}`,
          request.bytes,
        );
      }
      const mix = request.payload[6] ?? 0;
      if (mix > SUB_HARMONICS_MIX.rawMax) {
        return fail(
          "sub-harmonics-mix-out-of-range",
          `the sub-harmonics mix byte was ${mix}; the observed range is ` +
            `${SUB_HARMONICS_MIX.rawMin}…${SUB_HARMONICS_MIX.rawMax} %: ${formatHex(request.bytes)}`,
          request.bytes,
        );
      }
      const filter = request.payload[PAYLOAD_LENGTH - 1] ?? 0;
      if (filter !== SUB_HARMONICS_FILTER.hz24to36 && filter !== SUB_HARMONICS_FILTER.hz36to56) {
        return fail(
          "sub-harmonics-filter-unknown",
          `the sub-harmonics filter byte was 0x${filter.toString(16).padStart(2, "0")}; only 0x00 ` +
            `(24-36 Hz) and 0x01 (36-56 Hz) have been observed: ${formatHex(request.bytes)}`,
          request.bytes,
        );
      }
      return ok({
        kind: "set-sub-harmonics",
        channel: request.payload[0] ?? 0,
        subparam,
        bypassed: bypassed === 1,
        mixPercent: rawToPhysical(SUB_HARMONICS_MIX, mix),
        filter,
        acknowledged: bytesEqual(response.bytes, request.bytes),
      });
    }

    case "writeMemory": {
      const count = request.payload[2] ?? 0;
      if (count < 1 || count > PAYLOAD_LENGTH - 3) {
        return fail(
          "write-count-out-of-range",
          `a memory write carries 1…${PAYLOAD_LENGTH - 3} data bytes, the frame says ${count}: ` +
            `${formatHex(request.bytes)}`,
          request.bytes,
        );
      }
      return ok({
        kind: "write-memory",
        address: ((request.payload[0] ?? 0) << 8) | (request.payload[1] ?? 0),
        count,
        data: request.payload.subarray(3, 3 + count),
        acknowledged: bytesEqual(response.bytes, request.bytes),
      });
    }

    case "recallPreset": {
      const p = request.payload;
      const index = p[0] ?? 0;
      if (index >= 50 || [1, 2, 3, 4, 5, 6, 7].some((i) => (p[i] ?? 0) !== 0)) {
        return fail(
          "recall-preset-field-unknown",
          `a 0x1b has carried slot index 0x01 and seven 0x00 bytes; this one differs: ${formatHex(request.bytes)}`,
          request.bytes,
        );
      }
      return ok({ kind: "recall-preset", index, acknowledged: bytesEqual(response.bytes, request.bytes) });
    }

    case "writeByte": {
      const p = request.payload;
      if ([2, 3, 5, 6, 7].some((i) => (p[i] ?? 0) !== 0)) {
        return fail(
          "write-byte-field-unknown",
          `payload offsets 2, 3 and 5-7 of a 0x11 have only ever been 0x00: ${formatHex(request.bytes)}`,
          request.bytes,
        );
      }
      return ok({
        kind: "write-byte",
        address: ((p[0] ?? 0) << 8) | (p[1] ?? 0),
        value: p[4] ?? 0,
        acknowledged: bytesEqual(response.bytes, request.bytes),
      });
    }

    case "unknown21":
      return ok({ kind: "unknown-21", acknowledged: bytesEqual(response.bytes, request.bytes) });

    case "unknown20":
      return ok({
        kind: "unknown-20",
        value: ((request.payload[2] ?? 0) << 8) | (request.payload[3] ?? 0),
        acknowledged: bytesEqual(response.bytes, request.bytes),
      });

    case "setToneGenerator": {
      const index = request.payload[PAYLOAD_LENGTH - 2] ?? 0;
      const hz = rawToTableValue(TONE_GENERATOR_FREQUENCY, index);
      if (hz === undefined) {
        return fail(
          "tone-generator-frequency-unknown",
          `the tone generator frequency index was ${index}; the dropdown has ` +
            `${TONE_GENERATOR_FREQUENCY.values.length} entries and nothing outside them has been ` +
            `observed: ${formatHex(request.bytes)}`,
          request.bytes,
        );
      }
      const level = request.payload[PAYLOAD_LENGTH - 1] ?? 0;
      if (level < TONE_GENERATOR_LEVEL.rawMin || level > TONE_GENERATOR_LEVEL.rawMax) {
        return fail(
          "tone-generator-level-out-of-range",
          `the tone generator level byte was ${level}; only ` +
            `${TONE_GENERATOR_LEVEL.rawMin}…${TONE_GENERATOR_LEVEL.rawMax} is admitted, and even ` +
            `that is a placeholder — two adjacent points are all that has been measured: ` +
            `${formatHex(request.bytes)}`,
          request.bytes,
        );
      }
      return ok({
        kind: "set-tone-generator",
        frequencyIndex: index,
        frequencyHz: hz,
        levelDb: rawToPhysical(TONE_GENERATOR_LEVEL, level),
        acknowledged: bytesEqual(response.bytes, request.bytes),
      });
    }

    case "digitalInputQuery":
      return ok({
        kind: "digital-input-query",
        selector: request.payload[0] ?? 0,
        answer: response.payload.subarray(PAYLOAD_LENGTH - 3),
      });

    case "disconnect":
      return ok({ kind: "disconnect", acknowledged: bytesEqual(response.bytes, request.bytes) });

    case "setMute": {
      const value = request.payload[PAYLOAD_LENGTH - 1] ?? 0;
      if (value !== 0 && value !== 1) {
        return fail(
          "mute-value-unknown",
          `the mute value byte was 0x${value.toString(16).padStart(2, "0")}; only 0x00 (unmuted) and ` +
            `0x01 (muted) have been observed: ${formatHex(request.bytes)}`,
          request.bytes,
        );
      }
      return ok({
        kind: "set-mute",
        channel: request.payload[0] ?? 0,
        muted: value === 1,
        acknowledged: bytesEqual(response.bytes, request.bytes),
      });
    }
  }
}
