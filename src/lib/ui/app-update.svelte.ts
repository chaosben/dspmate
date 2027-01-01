/**
 * New versions of the app. The browser keeps a version and starts it without asking the network (`dev/offline.ts`); a newer one
 * is fetched in the background and waits. Here it is noticed, and put in place when the user says so.
 */
class AppUpdate {
  /** A newer version is fetched completely and waits. */
  ready = $state(false);
  /** It could not take over, because the app is open in another tab, perhaps with a unit. */
  elsewhere = $state(false);
  #registration: ServiceWorkerRegistration | undefined;
  #wanted = false;

  async start(url: string): Promise<void> {
    navigator.serviceWorker.addEventListener("controllerchange", () => {
      // the first visit ends up here as well, and needs no reload
      if (this.#wanted) location.reload();
    });
    try {
      const registration = await navigator.serviceWorker.register(url);
      this.#registration = registration;
      const follow = (worker: ServiceWorker | null): void => worker?.addEventListener("statechange", this.#look);
      registration.addEventListener("updatefound", () => follow(registration.installing));
      follow(registration.installing);
      follow(registration.waiting);
      this.#look();
    } catch {
      // without it the app works all the same, but not offline
    }
  }

  /** On the very first visit there is nothing older, so nothing is new. */
  #look = (): void => {
    this.ready = this.#registration?.active != null && this.#registration.waiting !== null;
  };

  /** Asks the server. Without a network there is no answer, and nothing to say about it. */
  check(): void {
    void this.#registration?.update().catch(() => {});
  }

  /** The waiting version decides: it alone sees the other tabs. */
  take(): void {
    const waiting = this.#registration?.waiting;
    if (waiting == null) return;
    this.elsewhere = false;
    this.#wanted = true;
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = ({ data }: MessageEvent<unknown>) => {
      port1.close();
      if (data !== "elsewhere") return;
      this.#wanted = false;
      this.elsewhere = true;
    };
    waiting.postMessage("take-over", [port2]);
  }
}
export const appUpdate = new AppUpdate();
