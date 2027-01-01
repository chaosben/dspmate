/**
 * Writes `sw.js`: the built app is kept by the browser, so it opens without a network, e.g. at a venue.
 *
 * Every build is a cache of its own, and a page only ever sees one build. A new one is fetched in the background and takes
 * over when the last open page is closed, or when the only open page asks for it (`app-update.svelte.ts`): never under a
 * connected unit.
 */

import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import type { Plugin } from "vite";

/** Only read by services that show a card for a shared link. */
const NOT_KEPT: ReadonlySet<string> = new Set(["preview.png"]);

const worker = (version: string, files: readonly string[]): string => `const CACHE = "dspmate-${version}";
const FILES = ${JSON.stringify(files)};
self.addEventListener("install", (event) => event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(FILES.map((file) => new Request(file, { cache: "reload" }))))));
self.addEventListener("activate", (event) => event.waitUntil(caches.keys()
  .then((names) => Promise.all(names.filter((name) => name.startsWith("dspmate-") && name !== CACHE).map((name) => caches.delete(name))))
  .then(() => self.clients.claim())));
self.addEventListener("message", (event) => {
  if (event.data !== "take-over") return;
  event.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((pages) => {
    const alone = pages.length <= 1;
    event.ports[0]?.postMessage(alone ? "taken" : "elsewhere");
    return alone ? self.skipWaiting() : undefined;
  }));
});
self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET" || new URL(request.url).origin !== self.location.origin) return;
  event.respondWith(caches.open(CACHE)
    .then(async (cache) => await cache.match(request, { ignoreSearch: request.mode === "navigate" }) ?? (request.mode === "navigate" ? cache.match("./") : undefined))
    .then((kept) => kept ?? fetch(request)));
});
`;

export function offline(): Plugin {
  let publicDir = "";
  return {
    name: "dspmate-offline",
    apply: "build",
    enforce: "post",
    configResolved: (config) => void (publicDir = config.publicDir),
    generateBundle: {
      order: "post",
      handler(_options, bundle) {
        const hash = createHash("sha256");
        const built = Object.values(bundle).filter(({ fileName }) => !fileName.endsWith(".map")).sort((a, b) => a.fileName.localeCompare(b.fileName));
        for (const file of built) hash.update(file.fileName).update(file.type === "chunk" ? file.code : file.source);
        const still = readdirSync(publicDir).filter((name) => !NOT_KEPT.has(name)).sort();
        for (const name of still) hash.update(name).update(readFileSync(join(publicDir, name)));
        const files = ["./", ...built.map(({ fileName }) => fileName).filter((name) => name !== "index.html"), ...still];
        this.emitFile({ type: "asset", fileName: "sw.js", source: worker(hash.digest("hex").slice(0, 12), files) });
      },
    },
  };
}
