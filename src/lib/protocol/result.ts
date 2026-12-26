/**
 * Result types for the protocol layer.
 *
 * Decoding is pure and synchronous and a malformed frame is an **expected** state, not an
 * exception: a serial link resynchronizing after a cable was replugged will produce one. Decoding
 * therefore returns a result the caller has to look at, so `session` and `ui` can report "protocol
 * error" instead of a stack trace disappearing into a promise.
 *
 * Encoding is the other way round: a value outside the protocol's structural limits is a programming
 * error above this layer — the model validates against the profile first — so encoders throw.
 */

export type ProtocolErrorCode =
  /** A 13-byte frame that is not framed by `f0` … `f7`: the byte stream is out of step. */
  | "frame-not-delimited"
  /** Fewer than 13 bytes handed to a single-frame decode. */
  | "frame-too-short"
  /** The response's command byte differs from the request's. */
  | "command-mismatch"
  /** A command byte no capture has ever shown. Never interpreted — see frames.md, "Not observed". */
  | "unknown-command"
  /** A read whose count byte cannot fit in the 8-byte payload. */
  | "read-count-out-of-range"
  /** A mute value byte other than `0x00` / `0x01`. */
  | "mute-value-unknown"
  /** A poll selector other than the observed `0x00` / `0x04`. */
  | "poll-selector-unknown"
  /** A GEQ band index beyond the device's 15 bands. */
  | "geq-band-out-of-range"
  /** A GEQ value byte outside the observed `0…48`, where the scaling is not defined. */
  | "geq-value-out-of-range"
  /** An output gain value outside the observed `0…550`, where the scaling is not defined. */
  | "output-gain-out-of-range"
  | "peq-band-out-of-range"
  | "peq-frequency-out-of-range"
  | "peq-q-out-of-range"
  | "peq-bypass-out-of-range"
  | "delay-out-of-range"
  | "output-source-unknown"
  | "eq-mode-unknown"
  /** A dynamics byte outside the range its law was measured over — see `outOfRange`. */
  | "compressor-threshold-out-of-range"
  | "compressor-ratio-out-of-range"
  | "compressor-knee-out-of-range"
  | "compressor-release-out-of-range"
  | "compressor-makeup-out-of-range"
  | "limiter-attack-out-of-range"
  | "limiter-release-out-of-range"
  | "limiter-amplitude-out-of-range"
  /** A crossover filter type beyond the twelve the tool offers. */
  | "crossover-type-unknown"
  /** A `0x04` HPF/LPF selector other than `0x00` / `0x01`. */
  | "crossover-filter-unknown"
  /** An `EQ Byp` mask with a bit set outside the two inputs. */
  /** A noise gate bypass byte other than `0x00` / `0x01`. */
  | "noise-gate-bypass-unknown"
  /** An AGC group byte beyond the six the tool sends. */
  | "agc-group-unknown"
  /** A feedback-eliminator / sub-harmonics selector other than `0x00` / `0x01`. */
  | "sub-fbk-selector-unknown"
  /** A feedback-eliminator activation byte other than `0x00` / `0x01`. */
  | "feedback-eliminator-active-unknown"
  /** A `Fbk Type` byte beyond the four sensitivity presets the tool offers. */
  | "feedback-type-unknown"
  /** A `Lift After` byte beyond the fifteen entries of the tool's dropdown. */
  | "feedback-lift-after-unknown"
  /** An `Enable Live Lift` byte other than `0x00` / `0x01`. */
  | "feedback-live-lift-unknown"
  /** A `FIX Notch Filter` byte beyond the `0…6` the tool offers. */
  | "feedback-notch-fix-out-of-range"
  /** A sensitivity byte outside the observed `0…9` (displayed `1…10`). */
  | "feedback-sensitivity-out-of-range"
  /** A `0x35` clear-scope byte other than `0x00` (live) / `0x01` (live and fixed). */
  | "feedback-clear-scope-unknown"
  /** A sub-harmonics bypass byte other than `0x00` / `0x01`. */
  | "sub-harmonics-bypass-unknown"
  /** A sub-harmonics mix byte outside the observed `0…100`. */
  | "sub-harmonics-mix-out-of-range"
  /** A sub-harmonics filter byte other than `0x00` (24-36 Hz) / `0x01` (36-56 Hz). */
  | "sub-harmonics-filter-unknown"
  /** A `0x38` sub-parameter id other than `0x00` (mix / bypass) / `0x01` (filter). */
  | "sub-harmonics-subparam-unknown"
  /** A `0x18` count byte that cannot fit in the payload beside its address. */
  | "write-count-out-of-range"
  | "write-byte-field-unknown"
  | "recall-preset-field-unknown"
  /** A tone generator frequency index beyond the fifteen entries of the tool's dropdown. */
  | "tone-generator-frequency-unknown"
  /** A tone generator level byte outside the placeholder range — see `TONE_GENERATOR_LEVEL`. */
  | "tone-generator-level-out-of-range"
  /** An input source byte beyond the four the tool offers. */
  | "input-source-unknown"
  /** An input mode byte other than `0x00` (Dual Mono) / `0x01` (Stereo). */
  | "input-mode-unknown"
  // t.racks DSP 206 (USB HID) — the framing codes of tracks-dsp206/frame.ts
  /** A HID report that is not 64 bytes long. */
  | "report-size"
  /** A report that does not begin with `10 02`. */
  | "frame-start-missing"
  /** A length byte that points past the end of the 64-byte report. */
  | "frame-length-overrun"
  /** No `10 03` at the offset the length byte gives. */
  | "frame-end-missing"
  /** The XOR over the frame does not equal its checksum byte. */
  | "checksum-mismatch"
  /** Stream bytes before a `10 02` that start no frame — skipped to resynchronise (LAN, serial). */
  | "stray-bytes"
  /** A frame whose data length does not match its command's layout. */
  | "data-length"
  /** A field value outside the range the tool reaches (beyond is an experiment, not a decode). */
  | "field-out-of-range"
  /** A device answer whose command does not fit the request it answers. */
  | "answer-unexpected"
  // device drivers
  /** A state change no observed request can produce, or only one that rewrites the whole device. */
  | "not-writable"
  /** A block path or field the device does not have. */
  | "unknown-parameter"
  /** A named operation this device does not offer. */
  | "unsupported-operation";

export interface ProtocolError {
  readonly code: ProtocolErrorCode;
  readonly message: string;
  /** The bytes that caused it, when there are any — for the UI and for a capture-side citation. */
  readonly bytes?: Uint8Array;
}

export type Result<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly error: ProtocolError };

export function ok<T>(value: T): Result<T> {
  return { ok: true, value };
}

export function fail<T>(code: ProtocolErrorCode, message: string, bytes?: Uint8Array): Result<T> {
  return { ok: false, error: bytes === undefined ? { code, message } : { code, message, bytes } };
}
