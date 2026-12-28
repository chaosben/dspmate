/** The running ring-out, as the components see it. It goes on while they come and go, and has to: outputs are raised. */

import { loweringFrom, RingOut, type KeptStart, type RingOutSetup, type RingOutState } from "../assistants/ring-out.ts";
import type { DeviceSession } from "../session/device-session.ts";
import { device } from "./device.svelte.ts";
import { locale, remember, remembered } from "./locale.svelte.ts";
import { soundCard } from "./sound-card.svelte.ts";

const TICK_MS = 40;
const KEY = "ringout.start";

class RingOutRun {
  state = $state.raw<RingOutState | undefined>(undefined);
  setup = $state.raw<RingOutSetup | undefined>(undefined);
  readonly running: boolean = $derived(this.state !== undefined && this.state.phase !== "finished");

  #assistant: RingOut | undefined;
  #ticker: ReturnType<typeof setInterval> | undefined;

  constructor() {
    document.addEventListener("visibilitychange", () => document.hidden && this.#assistant?.stop("hidden"));
    device.onLeaving = () => this.#assistant?.stop();
    device.onOpened = (session) => {
      // the result of a former connection says nothing about this one
      this.clear();
      if (!device.demo) this.#lower(session);
    };
  }

  start(setup: RingOutSetup): void {
    const [session, source] = [device.session, soundCard.source];
    if (session === undefined || source === undefined || this.running) return;
    const { demo, profile } = device;
    this.setup = setup;
    this.#assistant = new RingOut({
      ...setup, session, source, listening: soundCard.listening,
      keep: (start) => {
        if (!demo) remember(KEY, start === undefined ? "" : JSON.stringify({ model: profile?.identity.model ?? "", at: Date.now(), start } satisfies KeptStart));
      },
    });
    this.state = this.#assistant.state;
    this.#ticker = setInterval(() => this.#tick(), TICK_MS);
  }
  #tick(): void {
    this.#assistant?.tick();
    this.state = this.#assistant?.state;
    if (!this.running) clearInterval(this.#ticker);
  }

  stop(): void {
    this.#assistant?.stop();
  }
  /** Puts everything back that the run has changed. */
  discard(): void {
    if (this.#assistant !== undefined) device.restore(this.#assistant.before);
    this.clear();
  }
  clear(): void {
    if (this.running) return;
    clearInterval(this.#ticker);
    this.#assistant = undefined;
    this.state = undefined;
  }

  /** The link broke, or the page was closed, while the outputs were raised: the first thing now is to lower them. */
  #lower(session: DeviceSession): void {
    const stored = remembered(KEY);
    if (stored === undefined || stored === "") return;
    const changes = loweringFrom(stored, session.profile.identity.model, session.view, Date.now());
    if (changes === undefined) return;
    remember(KEY, "");
    if (changes.length > 0 && session.change(changes, { urgent: true }).ok) device.tell(locale.t("ringOut.lowered"));
  }
}

export const ringOut = new RingOutRun();
