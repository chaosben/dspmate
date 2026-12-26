import { svelte } from "@sveltejs/vite-plugin-svelte";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vite";
import { offline } from "./dev/offline.ts";
import { remote } from "./dev/remote.ts";

export default defineConfig({
  // relative: the same build runs on the domain and under a sub-path
  base: "./",
  plugins: [tailwindcss(), svelte(), remote(), offline()],
  // 127.0.0.1: a secure context for Web Serial and WebHID, and reachable from Windows out of WSL
  server: { host: "127.0.0.1", port: 5173, strictPort: true },
  preview: { host: "127.0.0.1", port: 4173, strictPort: true },
});
