/** Hands a text to the browser's download. */

export const timestamp = (): string => new Date().toISOString().slice(0, 19).replaceAll(":", "-");

export function download(name: string, json: string): void {
  const url = URL.createObjectURL(new Blob([json], { type: "application/json" }));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = name;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
