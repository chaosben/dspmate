/**
 * The page's side of the bench's remote control (`app/dev/remote.ts`): it operates the same controls a user does, by
 * the names a screen reader would read. Loaded by the development server only, and only with `?remote` in the address.
 */

import { RINGING } from "../analysis/ringing.ts";
import { peaksOf } from "../analysis/spectrum.ts";
import { DEVICES } from "../profiles/registry.ts";
import { device } from "../ui/device.svelte.ts";
import { ringOut } from "../ui/ring-out.svelte.ts";
import { soundCard } from "../ui/sound-card.svelte.ts";

export type Step =
  /** What can be operated and what is written on the page. */
  | { readonly do: "look" }
  /** The connection and, under `paths` (beginnings of block paths), the unit's values. */
  | { readonly do: "state"; readonly paths?: readonly string[] }
  | ({ readonly do: "click" } & Aim)
  /** Text, a list's option, or `true`/`false` for a switch. */
  | ({ readonly do: "set"; readonly value: string | boolean } & Aim)
  | { readonly do: "go"; readonly hash: string }
  /** Without the browser's picker: the unit has to have been picked once by hand. */
  | { readonly do: "connect"; readonly model: string; readonly password?: string }
  | { readonly do: "wait"; readonly for: "open" | "choose" | "password" | "settled"; readonly ms?: number }
  | { readonly do: "wait"; readonly for: "text"; readonly text: string; readonly ms?: number }
  | { readonly do: "sleep"; readonly ms: number };

interface Aim {
  readonly name: string;
  /** Text at the start of the part of the page it stands in: `Out 1`, `Limiter`. */
  readonly in?: string;
  readonly nth?: number;
}

type Control = HTMLElement & { disabled?: boolean };
const CONTROLS = "button, a[href], input, select, textarea, [role=button], [role=slider], [role=tab]";
const PARTS = "article, section, form, dialog, fieldset, nav, header, tr, li, [role=group], [role=dialog]";
const TICK_MS = 50;

const tidy = (text: string | null | undefined): string => (text ?? "").replace(/\s+/g, " ").trim();
const pause = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms));
const visible = (element: Element): boolean => element.checkVisibility({ visibilityProperty: true });

function nameOf(element: Element): string {
  const label = element instanceof HTMLInputElement || element instanceof HTMLSelectElement ? element.labels?.[0] : undefined;
  const by = element.getAttribute("aria-labelledby")?.split(" ").map((id) => tidy(document.getElementById(id)?.textContent)).join(" ");
  // a list's label holds its options as well: only what stands before them
  const written = label === undefined || label === null ? "" : tidy([...label.childNodes].filter((node) => !node.contains(element)).map((node) => node.textContent).join(" "));
  return tidy(element.getAttribute("aria-label")) || tidy(by) || written || (element instanceof HTMLSelectElement ? "" : tidy(element.textContent)) || tidy(element.getAttribute("title"));
}

function partsOf(element: Element): string[] {
  const parts: string[] = [];
  for (let part = element.parentElement?.closest(PARTS); part !== null && part !== undefined; part = part.parentElement?.closest(PARTS)) {
    const name = tidy(part.getAttribute("aria-label")) || tidy(part instanceof HTMLElement ? part.innerText : "").slice(0, 40);
    if (name !== "") parts.push(name);
  }
  return parts;
}

const controls = (): Control[] => {
  // an open dialog is all there is
  const root = [...document.querySelectorAll("dialog[open]")].at(-1) ?? document;
  return [...root.querySelectorAll<Control>(CONTROLS)].filter(visible);
};

function find({ name, in: part, nth }: Aim): Control {
  const inside = controls().filter((element) => part === undefined || partsOf(element).some((text) => text === part || text.startsWith(`${part} `)));
  const exact = inside.filter((element) => nameOf(element) === name);
  const found = exact.length > 0 ? exact : inside.filter((element) => nameOf(element).includes(name));
  const [first] = found;
  if (first === undefined) throw new Error(`nothing here is called "${name}"${part === undefined ? "" : ` in "${part}"`}`);
  if (nth === undefined && found.length > 1) throw new Error(`"${name}" is not unique: ${found.map((element) => `${nameOf(element)} in ${partsOf(element)[0] ?? "the page"}`).join("; ")}`);
  const chosen = nth === undefined ? first : found[nth];
  if (chosen === undefined) throw new Error(`there are only ${found.length} called "${name}"`);
  if (chosen.disabled === true) throw new Error(`"${name}" is disabled`);
  return chosen;
}

function valueOf(element: Element): string | boolean | undefined {
  if (element instanceof HTMLInputElement) {
    if (element.type === "password") return element.value === "" ? "" : "(typed)";
    return element.type === "checkbox" || element.type === "radio" ? element.checked : element.value;
  }
  if (element instanceof HTMLSelectElement) return tidy(element.selectedOptions[0]?.textContent);
  const pressed = element.getAttribute("aria-pressed") ?? element.getAttribute("aria-current") ?? element.getAttribute("aria-selected");
  return pressed === null ? undefined : pressed !== "false";
}

function put(element: Control, value: string | boolean): void {
  if (element instanceof HTMLInputElement && (element.type === "checkbox" || element.type === "radio")) {
    if (typeof value !== "boolean") throw new Error("a switch takes true or false");
    if (element.checked !== value) element.click();
    return;
  }
  if (element instanceof HTMLSelectElement) {
    const option = [...element.options].find((entry) => tidy(entry.textContent) === value);
    if (option === undefined) throw new Error(`the list has no "${value}": ${[...element.options].map((entry) => tidy(entry.textContent)).join(", ")}`);
    element.value = option.value;
    element.dispatchEvent(new Event("change", { bubbles: true }));
    return;
  }
  if (!(element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement)) throw new Error("this takes no value");
  element.focus();
  element.value = String(value);
  element.dispatchEvent(new Event("input", { bubbles: true }));
  element.dispatchEvent(new Event("change", { bubbles: true }));
  // a window in the background gets no focus events, and leaving the field is what commits it
  element.blur();
  if (!document.hasFocus()) element.dispatchEvent(new FocusEvent("blur"));
}

const look = () => ({
  title: document.title,
  hash: location.hash,
  text: tidy(document.body.innerText).slice(0, 4000),
  controls: controls().map((element) => {
    const value = valueOf(element);
    const [part] = partsOf(element);
    return { name: nameOf(element), ...(part === undefined ? {} : { in: part }), ...(value === undefined ? {} : { value }), ...(element.disabled === true ? { disabled: true } : {}) };
  }),
});

/** The narrow tones in front of the first input, or in the room. */
function tones(): readonly string[] {
  const spectrum = soundCard.spectrum([{ input: 0, db: 0 }]);
  if (spectrum === undefined) return [];
  const { lowHz, highHz } = RINGING;
  return peaksOf(spectrum, { lowHz, highHz, floorDb: -95, overDb: 10 }).toSorted((a, b) => b.db - a.db).slice(0, 6).map(({ frequency, db, over }) => `${frequency.toFixed(1)} Hz ${db.toFixed(1)} dB, ${over.toFixed(0)} over`);
}

/** Never the password: it is in none of these. */
const state = (paths: readonly string[] = []) => ({
  phase: device.phase.kind, model: device.profile?.identity.model, identity: device.identity, demo: device.demo,
  pending: device.pending, busy: device.busy, loaded: device.loaded, lock: device.lock, canUndo: device.canUndo, meters: device.meters,
  ringOut: ringOut.state, soundCard: { open: soundCard.source !== undefined, label: soundCard.source?.label, listening: soundCard.listening, levels: soundCard.levels, gains: soundCard.gains, quiet: soundCard.quiet, tones: tones() },
  problem: device.problem, farewell: device.farewell, notices: device.notices.map(({ kind, text }) => `${kind}: ${text}`),
  question: device.question === undefined ? undefined : { title: device.question.title, lines: device.question.lines, action: device.question.action },
  values: Object.fromEntries(Object.entries(device.view).filter(([path]) => paths.some((start) => path === start || path.startsWith(`${start}.`)))),
});

const settled = (): boolean => !device.pending && !device.busy;

async function wait(step: Extract<Step, { do: "wait" }>): Promise<unknown> {
  const end = Date.now() + (step.ms ?? 30_000);
  const there = (): boolean => {
    if (step.for === "text") return document.body.innerText.includes(step.text);
    return step.for === "settled" ? settled() : device.phase.kind === step.for;
  };
  while (!there()) {
    if (Date.now() > end) throw new Error(`waited in vain for ${step.for === "text" ? `"${step.text}"` : step.for}`);
    await pause(TICK_MS);
  }
  return "there";
}

async function perform(step: Step): Promise<unknown> {
  switch (step.do) {
    case "look": return look();
    case "state": return state(step.paths);
    case "click": {
      const element = find(step);
      element.click();
      return nameOf(element);
    }
    case "set": {
      const element = find(step);
      put(element, step.value);
      await pause(TICK_MS);
      return valueOf(element);
    }
    case "go": return (location.hash = step.hash);
    case "connect": {
      const entry = DEVICES.find(({ model }) => model === step.model);
      if (entry === undefined) throw new Error(`no such model: ${DEVICES.map(({ model }) => model).join(", ")}`);
      await device.connect(entry, step.password, true);
      return { phase: device.phase.kind, problem: device.problem };
    }
    case "wait": return wait(step);
    case "sleep": return pause(step.ms);
  }
}

/** Ends at the first step that fails: what follows was meant for the state it should have led to. */
export async function run(steps: readonly Step[]): Promise<{ results: unknown[]; error?: string }> {
  const results: unknown[] = [];
  for (const step of steps) {
    try {
      results.push((await perform(step)) ?? null);
      await pause(TICK_MS);
    } catch (error) {
      return { results, error: `step ${results.length + 1} (${step.do}): ${error instanceof Error ? error.message : String(error)}` };
    }
  }
  return { results };
}

// written out: Vite provides it only where it reads these very words
const hot = import.meta.hot;
hot?.on("remote:ask", ({ id, steps }: { id: number; steps: readonly Step[] }) => {
  hot.send("remote:answer", { id, answer: "taken" });
  void run(steps).then((answer) => hot.send("remote:answer", { id, answer }));
});
