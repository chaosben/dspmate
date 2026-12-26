<script lang="ts">
  import type { StripRef } from "../protocol/driver.ts";
  import type { DeviceProfile } from "../profiles/types.ts";
  import AppHeader from "./AppHeader.svelte";
  import AssistantsPage from "./AssistantsPage.svelte";
  import { device } from "./device.svelte.ts";
  import { locale } from "./locale.svelte.ts";
  import MixerPage from "./MixerPage.svelte";
  import PresetsPage from "./PresetsPage.svelte";
  import SoundCard from "./SoundCard.svelte";
  import SystemPage from "./SystemPage.svelte";

  let { profile }: { profile: DeviceProfile } = $props();

  const PAGES = [["mixer", "channels"], ["presets", "presets"], ["assistants", "assistants"], ["system", "devicePage"]] as const;
  let page = $state<(typeof PAGES)[number][0]>("mixer");
  let assistant = $state.raw<string>();
  let strip = $state.raw<StripRef>({ side: "input", index: 0 });
  let recent = $state.raw<readonly string[]>([]);

  const status = $derived(locale.t(device.phase.kind === "lost" ? "lost" : device.reserved ? "assistantRuns" : device.busy ? "working" : device.pending ? "sending" : "synced"));

  function shortcut(event: KeyboardEvent): void {
    if (!(event.ctrlKey || event.metaKey) || event.target instanceof HTMLInputElement) return;
    const key = event.key.toLowerCase();
    if (key === "z" || key === "y") {
      event.preventDefault();
      if (key === "y" || event.shiftKey) device.redo();
      else device.undo();
    }
  }
</script>

<svelte:window onkeydown={shortcut} />

<div class="flex min-h-dvh flex-col md:h-dvh">
  <AppHeader>
    <h1 class="truncate font-semibold">{profile.identity.manufacturer} {profile.identity.model}</h1>
    {#if device.demo}<span class="badge badge-info badge-sm" title={locale.t("demo")}>Demo</span>{/if}
    {#if device.loaded !== undefined}
      {const { slot, name, changed } = $derived(device.loaded)}
      {const number = $derived(slot === undefined ? undefined : profile.presets.slots[slot]?.label)}
      <button class="btn btn-ghost btn-sm max-w-64 gap-2 2xl:max-w-96 px-2 font-normal" title={locale.t("presetHint")} onclick={() => (page = "presets")}>
        <span class="icon-[material-symbols-light--bookmark-outline] size-5 shrink-0"></span>
        <span class="sr-only">Preset</span>
        {#if number !== undefined}<span class="badge badge-outline badge-sm shrink-0 font-semibold tabular-nums">{number}</span><span class="sr-only">:</span>{/if}
        <span class="truncate">{name}</span>
        {#if changed}<span class="shrink-0 max-xl:status max-xl:status-warning xl:badge xl:badge-warning xl:badge-sm" title={locale.t("presetChanged")}><span class="max-xl:sr-only">{locale.t("presetChanged")}</span></span>{/if}
      </button>
    {/if}
    <div role="tablist" class="tabs tabs-border">
      {#each PAGES as [id, label] (id)}
        <button role="tab" class={["tab h-9", page === id && "tab-active"]} aria-selected={page === id} disabled={device.reserved && page !== id} onclick={() => (page = id)}>{locale.t(label)}</button>
      {/each}
    </div>
    <div class="ml-auto flex items-center gap-1">
      {#if device.untested}
        <button class="btn btn-square btn-ghost btn-sm" aria-label={locale.t("untestedFirmware", { n: profile.identity.testedVersions.join(", ") })} title={locale.t("untestedFirmware", { n: profile.identity.testedVersions.join(", ") })} onclick={() => (page = "system")}
          ><span class="icon-[material-symbols-light--info-outline] size-6"></span></button
        >
      {/if}
      <span class="flex items-center gap-2 px-2 text-sm text-base-content/70" aria-live="polite" title={status}>
        <span class={["status", device.phase.kind === "lost" ? "status-error" : device.pending || device.busy ? "status-warning" : "status-success"]}></span>
        <span class="max-2xl:sr-only">{status}</span>
      </span>
      <SoundCard {profile} />
      <button class="btn btn-square btn-ghost btn-sm" aria-label={locale.t("undo")} title={locale.t("undo")} disabled={!device.editable || !device.canUndo} onclick={() => device.undo()}
        ><span class="icon-[material-symbols-light--undo] size-6"></span></button
      >
      <button class="btn btn-square btn-ghost btn-sm" aria-label={locale.t("redo")} title={locale.t("redo")} disabled={!device.editable || !device.canRedo} onclick={() => device.redo()}
        ><span class="icon-[material-symbols-light--redo] size-6"></span></button
      >
      <button class="btn btn-square btn-ghost btn-sm" aria-label={locale.t("refresh")} title={locale.t("refresh")} disabled={!device.editable} onclick={() => device.refresh()}
        ><span class="icon-[material-symbols-light--refresh] size-6"></span></button
      >
      <button class="btn btn-square btn-ghost btn-sm" aria-label={locale.t("disconnect")} title={locale.t("disconnect")} disabled={device.reserved} onclick={() => device.disconnect()}><span class="icon-[material-symbols-light--logout] size-6"></span></button>
    </div>
  </AppHeader>

  {#if device.phase.kind === "lost"}
    <div role="alert" class="alert alert-error shrink-0 rounded-none">
      <div class="flex flex-col gap-1">
        <p class="font-semibold">{locale.t("lost")}</p>
        <p>{locale.t(profile.transports.some((transport) => transport.kind === "hid" && !transport.hasSerialNumber) ? "selectAgain" : "reconnecting")}</p>
        {#if profile.afterLostLink?.kind === "panel-locked"}<p>{locale.t("panelHint")}</p>{/if}
        {#if device.retryProblem !== undefined}<p class="text-sm">{locale.t("lastAttempt", { reason: device.retryProblem })}</p>{/if}
      </div>
      <button class="btn btn-primary btn-sm" onclick={() => device.pickAgain()}>{locale.t("pickAgain")}</button>
    </div>
  {/if}

  <main class="flex min-h-0 flex-1 flex-col">
    {#if page === "mixer"}
      <MixerPage {profile} bind:at={strip} bind:recent />
    {:else}
      <div class="min-h-0 flex-1 overflow-y-auto p-4">
        <div class="mx-auto flex w-full max-w-7xl flex-col gap-4">
          {#if page === "presets"}<PresetsPage {profile} />{:else if page === "assistants"}<AssistantsPage {profile} bind:open={assistant} />{:else}<SystemPage {profile} />{/if}
        </div>
      </div>
    {/if}
  </main>
</div>
