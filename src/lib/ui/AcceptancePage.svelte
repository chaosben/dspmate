<script lang="ts">
  import type { DeviceProfile } from "../profiles/types.ts";
  import { runAcceptance, type Acceptance, type StepResult } from "../session/acceptance.ts";
  import { writeSettings } from "../session/settings-file.ts";
  import { device } from "./device.svelte.ts";
  import { download, timestamp } from "./download.ts";
  import { locale } from "./locale.svelte.ts";
  import { addToReport, saveReport } from "./report.ts";

  let { profile }: { profile: DeviceProfile } = $props();

  let quiet = $state(false);
  let steps = $state.raw<readonly StepResult[]>([]);
  let total = $state(1);
  let result = $state.raw<Acceptance>();
  let broken = $state<string>();
  let running = $state.raw<AbortController>();
  const passed = $derived(result !== undefined && result.steps.every((step) => step.deviations.length === 0 && step.problem === undefined));

  const putBack = $derived(steps.some((step) => step.name === "restore" && step.deviations.length === 0 && step.problem === undefined));

  async function start(): Promise<void> {
    const { session, identity } = device;
    if (session === undefined) return;
    const { model } = profile.identity;
    // the way back exists before anything is written
    download(`${model.replaceAll(" ", "-")}-before-acceptance-${timestamp()}.json`, writeSettings(profile, session.view, new Date()));
    steps = [];
    result = undefined;
    broken = undefined;
    const stop = new AbortController();
    running = stop;
    try {
      result = await runAcceptance({
        session,
        reopen: () => device.reopen(),
        signal: stop.signal,
        onStep: (step, _done, all) => {
          steps = [...steps, step];
          total = all;
        },
      });
    } catch (error) {
      broken = error instanceof Error ? error.message : String(error);
    } finally {
      running = undefined;
      addToReport("acceptance", { model, identity, demo: device.demo, ...(result ?? { steps }), ...(broken === undefined ? {} : { broken }) });
    }
  }
</script>

<div class="flex max-w-prose flex-col gap-2">
  <p>{locale.t("acceptanceWhat")}</p>
  <div role="alert" class="alert alert-warning"><p>{locale.t("acceptanceLoud")}</p></div>
  <label class="flex items-center gap-2">
    <input type="checkbox" class="checkbox" bind:checked={quiet} disabled={running !== undefined} />
    {locale.t("acceptanceQuiet")}
  </label>
</div>

<div class="flex flex-wrap items-center gap-4">
  {#if running === undefined}
    <button class="btn btn-primary" disabled={!quiet || device.phase.kind !== "open"} onclick={start}>{locale.t("acceptanceStart")}</button>
  {:else}
    <button class="btn btn-warning" disabled={running.signal.aborted} onclick={() => running?.abort()}>{locale.t("acceptanceStop")}</button>
    <progress class="progress w-56 progress-primary" value={steps.length} max={total}></progress>
  {/if}
  <button class="btn" disabled={running !== undefined || steps.length === 0} onclick={saveReport}>{locale.t("report")}</button>
</div>

<div aria-live="polite">
  {#if broken !== undefined}
    <p class="alert alert-error">{locale.t("acceptanceBroken", { n: broken })} {locale.t(putBack ? "acceptanceUnproven" : "acceptanceNotRestored")}</p>
  {:else if result !== undefined}
    <p class={["alert", passed ? "alert-success" : "alert-error"]}>
      {locale.t(!result.restored ? "acceptanceNotRestored" : passed ? "acceptancePassed" : "acceptanceFailed")}
    </p>
  {/if}
</div>

{#if steps.length > 0}
  <div class="overflow-x-auto">
    <table class="table table-sm">
      <thead>
        <tr>
          <th>{locale.t("acceptanceStep")}</th>
          <th>{locale.t("acceptanceFields")}</th>
          <th>{locale.t("acceptanceSeconds")}</th>
          <th>{locale.t("acceptanceDeviations")}</th>
        </tr>
      </thead>
      <tbody>
        {#each steps as step (step.name)}
          <tr>
            <td>{step.name}</td>
            <td>{step.fields}</td>
            <td>{(step.ms / 1000).toFixed(1)}</td>
            <td>
              {step.deviations.length}
              {#if step.problem !== undefined}<p class="text-error">{step.problem}</p>{/if}
              {#each step.deviations.slice(0, 5) as { path, field, wanted, found } (`${path}.${field}`)}
                <p class="text-error">{device.describe(path, field)}: {String(wanted)} → {String(found)}</p>
              {/each}
            </td>
          </tr>
        {/each}
      </tbody>
    </table>
  </div>
{/if}
