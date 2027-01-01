import { mount } from "svelte";
import App from "./App.svelte";
import "./app.css";
import { appUpdate } from "./lib/ui/app-update.svelte.ts";

const target = document.getElementById("app");
if (target === null) throw new Error("index.html has no #app element");
mount(App, { target });

// works without a network from the second visit on; what it keeps is in dev/offline.ts
if (import.meta.env.PROD && "serviceWorker" in navigator) void appUpdate.start(`${import.meta.env.BASE_URL}sw.js`);

// the bench's remote control; the built app does not contain it
if (import.meta.env.DEV && new URLSearchParams(location.search).has("remote")) void import("./lib/bench/remote.ts");
