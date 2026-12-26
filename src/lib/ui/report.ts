/** What the audio check and the acceptance run found, collected for one file the operator saves. Nothing is sent anywhere. */

import { download, timestamp } from "./download.ts";

export type ReportSection = "audio" | "acceptance" | "loopback" | "clicks";

const runs: { section: ReportSection; at: string; result: unknown }[] = [];

export function addToReport(section: ReportSection, result: unknown): void {
  runs.push({ section, at: new Date().toISOString(), result });
}

export function saveReport(): void {
  const body = JSON.stringify({ format: "dspmate-bench-report", version: 1, browser: navigator.userAgent, runs }, (_key, value: unknown) => (value === Number.POSITIVE_INFINITY ? "∞" : value), 2);
  download(`dspmate-bench-${timestamp()}.json`, body);
}
