/**
 * Hex in the sniffer's format: lowercase, byte-separated by spaces — so a value printed
 * here can be grepped in a capture and pasted into `protocol/` unchanged.
 */

export function formatHex(bytes: Uint8Array): string {
  let text = "";
  for (const byte of bytes) {
    if (text.length > 0) text += " ";
    text += byte.toString(16).padStart(2, "0");
  }
  return text;
}

/** Reads `formatHex` output back, with or without the separators. */
export function parseHex(text: string): Uint8Array {
  const digits = text.replace(/\s+/g, "");
  if (digits.length % 2 !== 0) throw new RangeError(`odd number of hex digits: "${text}"`);
  const bytes = new Uint8Array(digits.length / 2);
  for (let index = 0; index < bytes.length; index += 1) {
    const pair = digits.slice(index * 2, index * 2 + 2);
    const value = Number.parseInt(pair, 16);
    if (!Number.isInteger(value)) throw new RangeError(`not hex: "${pair}" in "${text}"`);
    bytes[index] = value;
  }
  return bytes;
}

export function bytesEqual(left: Uint8Array, right: Uint8Array): boolean {
  if (left.length !== right.length) return false;
  return left.every((byte, index) => byte === right[index]);
}
