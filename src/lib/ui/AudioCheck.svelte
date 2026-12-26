<script lang="ts">
  import { onDestroy, onMount } from "svelte";
  import { judgeSteadiness, type Reading, type Steadiness } from "../analysis/level.ts";
  import { allowAudio, listAudioDevices, openAudioInput, type AudioDevices, type AudioInput } from "../audio/input.ts";
  import { locale } from "./locale.svelte.ts";
  import LoopbackCheck from "./LoopbackCheck.svelte";
  import { addToReport } from "./report.ts";

  const DISPLAY_MS = 200;
  const CHECK_MS = 10_000;

  const available = "mediaDevices" in navigator;
  let devices = $state.raw<AudioDevices>({ inputs: [], outputs: [] });
  let deviceId = $state("");
  let input = $state.raw<AudioInput>();
  let readings = $state.raw<readonly Reading[]>([]);
  let results = $state.raw<readonly Steadiness[]>([]);
  let problem = $state<string>();
  let opening = $state(false);
  /** Readings per channel while a check runs. */
  let recording: Reading[][] | undefined;
  let checking = $state(false);
  let ticker: ReturnType<typeof setInterval> | undefined;
  let checkEnd: ReturnType<typeof setTimeout> | undefined;

  function tick(): void {
    if (input === undefined) return;
    readings = input.read();
    recording?.forEach((channel, index) => {
      const reading = readings[index];
      if (reading !== undefined) channel.push(reading);
    });
  }

  onMount(async () => {
    if (available) devices = await listAudioDevices();
  });

  async function allow(): Promise<void> {
    problem = undefined;
    try {
      devices = await allowAudio();
    } catch (error) {
      problem = error instanceof Error ? error.message : String(error);
    }
  }

  async function open(): Promise<void> {
    opening = true;
    problem = undefined;
    results = [];
    try {
      const opened = await openAudioInput(deviceId === "" ? undefined : deviceId);
      opened.onEnded(() => {
        problem = locale.t("audioLost");
        void close();
      });
      input = opened;
      deviceId = opened.settings.deviceId ?? deviceId;
      ticker = setInterval(tick, DISPLAY_MS);
    } catch (error) {
      problem = error instanceof Error ? error.message : String(error);
      addToReport("audio", { ok: false, message: problem });
    } finally {
      opening = false;
    }
  }

  async function close(): Promise<void> {
    clearInterval(ticker);
    clearTimeout(checkEnd);
    recording = undefined;
    checking = false;
    readings = [];
    const closing = input;
    input = undefined;
    await closing?.close();
  }

  function check(): void {
    const checked = input;
    if (checked === undefined) return;
    recording = Array.from({ length: checked.channelCount }, () => []);
    checking = true;
    results = [];
    checkEnd = setTimeout(() => {
      const recorded = recording ?? [];
      recording = undefined;
      checking = false;
      try {
        results = recorded.map(judgeSteadiness);
        const { label, settings, channelCount, sampleRate } = checked;
        addToReport("audio", { ok: true, label, settings, channelCount, sampleRate, results, readings: recorded });
      } catch (error) {
        problem = error instanceof Error ? error.message : String(error);
      }
    }, CHECK_MS);
  }

  onDestroy(() => void close());

  const db = (value: number): string => (Number.isFinite(value) ? `${locale.number(value, 1)} dB` : Number.isNaN(value) ? "–" : `${value < 0 ? "−" : ""}∞ dB`);
  const hz = (value: number | undefined): string =>
    value === undefined ? locale.t("audioNoTone") : `${locale.number(value, 1)} Hz`;
</script>

<section class="card card-border min-w-0 bg-base-200 lg:col-span-2">
  <div class="card-body">
    <h2 class="card-title">{locale.t("audio")}</h2>
    {#if !available}
      <div role="alert" class="alert alert-warning">{locale.t("noApi")}</div>
    {:else}
      <p>{locale.t("audioHint")}</p>
      {#if devices.inputs.length > 0}
        <label class="flex flex-col gap-1">
          <span>{locale.t("audioDevice")}</span>
          <select class="select w-full" bind:value={deviceId} disabled={input !== undefined}>
            <option value="">{locale.t("audioDefault")}</option>
            {#each devices.inputs as device (device.deviceId)}
              <option value={device.deviceId}>{device.label}</option>
            {/each}
          </select>
        </label>
      {/if}
      <div class="card-actions">
        {#if devices.inputs.length === 0}
          <button class="btn btn-primary" onclick={allow}>{locale.t("audioAllow")}</button>
        {:else if input === undefined}
          <button class="btn" onclick={open} disabled={opening}>{locale.t("audioStart")}</button>
        {:else}
          <button class="btn" onclick={check} disabled={checking}>
            {#if checking}<span class="loading loading-spinner loading-sm"></span>{/if}
            {locale.t(checking ? "steadyRunning" : "steadyRun")}
          </button>
          <button class="btn btn-ghost" onclick={close}>{locale.t("audioStop")}</button>
        {/if}
      </div>
    {/if}

    {#if problem !== undefined}
      <div role="alert" class="alert alert-error"><span class="break-words">{problem}</span></div>
    {/if}

    {#if input !== undefined}
      <p class="text-base-content/70">{input.label} · {locale.number(input.sampleRate, 0)} Hz</p>
      <div class="overflow-x-auto">
        <table class="table table-sm whitespace-nowrap tabular-nums">
          <thead>
            <tr>
              <th>{locale.t("channel")}</th><th>{locale.t("level")}</th><th>{locale.t("peak")}</th><th>{locale.t("tone")}</th>
            </tr>
          </thead>
          <tbody>
            {#each readings as reading, channel (channel)}
              <tr>
                <th>{locale.t("input").replace("{n}", String(channel + 1))}</th>
                <td>{db(reading.rmsDb)}</td><td>{db(reading.peakDb)}</td><td>{hz(reading.frequencyHz)}</td>
              </tr>
            {/each}
          </tbody>
        </table>
      </div>
    {/if}

    {#if results.length > 0}
      <div class="overflow-x-auto" aria-live="polite">
        <table class="table table-sm whitespace-nowrap tabular-nums">
          <thead>
            <tr>
              <th>{locale.t("verdict")}</th><th>{locale.t("spread")}</th><th>{locale.t("drift")}</th><th>{locale.t("tone")}</th>
            </tr>
          </thead>
          <tbody>
            {#each results as result, channel (channel)}
              <tr>
                <th>
                  <span class={["status", result.verdict === "steady" ? "status-success" : "status-warning"]}></span>
                  {locale.t("input").replace("{n}", String(channel + 1))}: {locale.t(result.verdict)}
                </th>
                <td>{db(result.highestDb - result.lowestDb)}</td><td>{db(result.driftDb)}</td><td>{hz(result.frequencyHz)}</td>
              </tr>
            {/each}
          </tbody>
        </table>
      </div>
    {/if}
  </div>
</section>

{#if devices.inputs.length > 0 && input === undefined}
  <LoopbackCheck {devices} {deviceId} />
{/if}
