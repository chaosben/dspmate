<script lang="ts">
  import { onDestroy } from "svelte";
  import { disturbanceOf } from "../analysis/disturbance.ts";
  import { judgePath, type PathCheck } from "../analysis/level.ts";
  import type { AudioDevices } from "../audio/input.ts";
  import { openLoopback, type Loopback } from "../audio/loopback.ts";
  import { runClickTest, type ClickResult } from "../session/click-test.ts";
  import ConnectPage from "./ConnectPage.svelte";
  import { device } from "./device.svelte.ts";
  import { locale } from "./locale.svelte.ts";
  import { addToReport } from "./report.ts";

  let { devices, deviceId }: { devices: AudioDevices; deviceId: string } = $props();

  const TONE_HZ = 1000;
  const LOUD_DB = -20;
  const STEP_DB = 20;
  const SETTLE_MS = 500;
  /** The change goes out early in the take and has reached the unit well before its end. */
  const TAKE = { ms: 800, afterMs: 150 } as const;

  let outputId = $state("");
  let running = $state.raw<AbortController>();
  let problem = $state<string>();
  let path = $state.raw<PathCheck>();
  let clicks = $state.raw<readonly ClickResult[]>([]);
  let total = $state(1);
  let restored = $state<boolean>();
  const ready = $derived(deviceId !== "" && outputId !== "" && running === undefined);

  const pause = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
  const db = (value: number): string => (Number.isFinite(value) ? `${locale.number(value, 1)} dB` : "–");
  const median = (values: readonly number[]): number => values.toSorted((a, b) => a - b)[Math.floor(values.length / 2)] ?? Number.NaN;

  async function withLoopback(run: (loop: Loopback, signal: AbortSignal) => Promise<void>): Promise<void> {
    const stop = new AbortController();
    running = stop;
    problem = undefined;
    let loop: Loopback | undefined;
    try {
      loop = await openLoopback(deviceId, outputId, TONE_HZ);
      loop.tone(LOUD_DB);
      await pause(SETTLE_MS);
      await run(loop, stop.signal);
    } catch (error) {
      problem = error instanceof Error ? error.message : String(error);
      addToReport("loopback", { ok: false, message: problem });
    } finally {
      await loop?.close();
      running = undefined;
    }
  }

  const checkPath = (): Promise<void> =>
    withLoopback(async (loop) => {
      path = undefined;
      const loud = await loop.record(5000);
      loop.tone(LOUD_DB - STEP_DB);
      await pause(SETTLE_MS);
      const quiet = await loop.record(2000);
      path = judgePath(loud, quiet, loop.sampleRate, STEP_DB);
      const { settings, label, sampleRate } = loop;
      addToReport("loopback", { ok: true, label, settings, sampleRate, playedDb: [LOUD_DB, LOUD_DB - STEP_DB], ...path });
    });

  const measureClicks = (): Promise<void> =>
    withLoopback(async (loop, signal) => {
      const { session } = device;
      if (session === undefined) return;
      clicks = [];
      restored = undefined;
      try {
        restored = await runClickTest({
          session,
          signal,
          judge: async (run) => disturbanceOf(await loop.record(TAKE.ms, { afterMs: TAKE.afterMs, run }), loop.sampleRate, TONE_HZ),
          onResult: (result, _done, all) => {
            clicks = [...clicks, result];
            total = all;
          },
        });
      } finally {
        addToReport("clicks", { model: device.profile?.identity.model, demo: device.demo, sampleRate: loop.sampleRate, take: TAKE, playedDb: LOUD_DB, restored, results: clicks });
      }
    });

  onDestroy(() => running?.abort());
</script>

<section class="card card-border min-w-0 bg-base-200">
  <div class="card-body">
    <h2 class="card-title">{locale.t("loopTitle")}</h2>
    <p>{locale.t("loopHint")}</p>
    <label class="flex flex-col gap-1">
      <span>{locale.t("loopOutput")}</span>
      <select class="select w-full" bind:value={outputId} disabled={running !== undefined}>
        <option value="" disabled>–</option>
        {#each devices.outputs as output (output.deviceId)}
          <option value={output.deviceId}>{output.label}</option>
        {/each}
      </select>
    </label>
    <p>{locale.t("loopClicksHint")}</p>
    <div class="card-actions items-center">
      <button class="btn btn-primary" disabled={!ready} onclick={checkPath}>{locale.t("loopPath")}</button>
      <button class="btn btn-primary" disabled={!ready || device.phase.kind !== "open"} onclick={measureClicks}>{locale.t("loopClicks")}</button>
      {#if running !== undefined}
        <button class="btn btn-warning" disabled={running.signal.aborted} onclick={() => running?.abort()}>{locale.t("acceptanceStop")}</button>
        <progress class="progress w-56 progress-primary" value={clicks.length} max={total}></progress>
      {/if}
    </div>

    <div aria-live="polite" class="flex flex-col gap-2">
      {#if problem !== undefined}<p class="alert alert-error">{problem}</p>{/if}
      {#if path !== undefined}
        <p class={["alert", path.verdict === "unchanged" ? "alert-success" : "alert-error"]}>
          {locale.t(path.verdict)}
          {locale.t("loopLevels", { a: db(path.loudDb), b: db(path.quietDb), c: `${locale.number(path.spreadDb, 2)} dB` })}
        </p>
      {/if}
      {#if restored !== undefined}
        <p class={["alert", restored ? "alert-success" : "alert-error"]}>{locale.t(restored ? "clickRestored" : "acceptanceNotRestored")}</p>
      {/if}
    </div>

    {#if clicks.length > 0}
      <div class="overflow-x-auto">
        <table class="table table-sm whitespace-nowrap tabular-nums">
          <thead>
            <tr><th>{locale.t("clickCase")}</th><th>{locale.t("clickSpike")}</th><th>{locale.t("clickTypical")}</th><th>{locale.t("clickLevel")}</th></tr>
          </thead>
          <tbody>
            {#each clicks as { name, takes, problem: refused } (name)}
              <tr>
                <td>{name}{#if refused !== undefined}<p class="text-error">{refused}</p>{/if}</td>
                <td>{db(Math.max(...takes.map(({ spikeDb }) => spikeDb)))}</td>
                <td>{db(median(takes.map(({ spikeDb }) => spikeDb)))}</td>
                <td>{db(takes[0]?.levelChangeDb ?? Number.NaN)}</td>
              </tr>
            {/each}
          </tbody>
        </table>
      </div>
    {/if}
  </div>
</section>
{#if device.profile === undefined}<ConnectPage />{/if}
