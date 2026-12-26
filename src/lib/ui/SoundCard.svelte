<script lang="ts">
  import { onMount } from "svelte";
  import type { DeviceProfile } from "../profiles/types.ts";
  import { device } from "./device.svelte.ts";
  import { locale } from "./locale.svelte.ts";
  import Meter from "./Meter.svelte";
  import { ROOM_ID, soundCard } from "./sound-card.svelte.ts";

  /** The audio interface on the Y cable: choosing it, and which of its channels belongs to which input of the unit. */
  let { profile }: { profile: DeviceProfile } = $props();

  const inputs = $derived(profile.topology.inputs);
  const source = $derived(soundCard.source);
  const channels = $derived(Array.from({ length: source?.channelCount ?? 0 }, (_, channel) => channel));
  const FLOOR_DB = -80;
  const share = (db: number | undefined): number => (db === undefined ? 0 : Math.min(1, Math.max(0, 1 - db / FLOOR_DB)));
  const nameOf = (index: number): string => device.stripName({ side: "input", index });

  onMount(() => {
    const list = (): void => void soundCard.list();
    list();
    if (!soundCard.available) return;
    navigator.mediaDevices.addEventListener("devicechange", list);
    return () => {
      navigator.mediaDevices.removeEventListener("devicechange", list);
      void soundCard.close();
    };
  });

  const assign = (input: number, value: string): void => soundCard.assign(inputs.map((_, n) => (n === input ? (value === "" ? undefined : Number(value)) : soundCard.wiring[n])));
  const { result } = $derived(soundCard);
</script>

<button
  class={["btn btn-square btn-ghost btn-sm", source !== undefined && "text-info"]}
  popovertarget="sound-card"
  style="anchor-name:--sound-card"
  aria-label={locale.t("soundCard")}
  title={locale.t(source === undefined ? "soundCard" : "soundCardOn", { n: source?.label ?? "" })}><span class="icon-[material-symbols-light--graphic-eq] size-6"></span></button
>
<div popover id="sound-card" style="position-anchor:--sound-card" class="dropdown dropdown-end max-h-[80vh] w-[28rem] max-w-[95vw] overflow-y-auto rounded-box border border-base-content/10 bg-base-200 p-4 text-base font-normal shadow-lg">
  <div class="flex flex-col gap-3">
    <h2 class="font-semibold">{locale.t("soundCard")}</h2>
    <p class="text-sm">{locale.t("soundCardHint")}</p>
    {#if !soundCard.available && !device.demo}
      <div role="alert" class="alert alert-warning">{locale.t("noAudio")}</div>
    {:else if source === undefined}
      <ul class="list-disc space-y-1 pl-5 text-sm">
        <li>{locale.t("wiringLine")}</li>
        <li><strong>{locale.t("wiringPhantom")}</strong> {locale.t("wiringPhantomWhy")}</li>
        <li>{locale.t("wiringMonitoring")}</li>
      </ul>
      {#if device.demo || soundCard.devices.length > 0}
        <label class="flex flex-col gap-1 text-sm">
          {locale.t("audioDevice")}
          <select class="select w-full" bind:value={soundCard.deviceId}>
            {#if device.demo}<option value={ROOM_ID}>{locale.t("room")}</option>{/if}
            {#if !device.demo && !soundCard.devices.some(({ deviceId }) => deviceId === soundCard.deviceId)}<option value={soundCard.deviceId}>{locale.t("pleaseChoose")}</option>{/if}
            {#each soundCard.devices as { deviceId, label } (deviceId)}<option value={deviceId}>{label}</option>{/each}
          </select>
        </label>
      {/if}
      <button class="btn btn-primary btn-sm self-start" disabled={soundCard.opening} onclick={() => soundCard.open()}>
        {locale.t(device.demo || soundCard.devices.length > 0 ? "soundCardOpen" : "audioAllow")}
      </button>
    {:else}
      <p class="text-sm text-base-content/70">{source.label} · {locale.t("channelCount", { n: source.channelCount })} · {locale.number(source.sampleRate / 1000, source.sampleRate % 1000 === 0 ? 0 : 1)} kHz</p>
      {#if source.channelCount < inputs.length}<p class="text-sm text-warning">{locale.t("fewChannels", { a: source.channelCount, b: inputs.length })}</p>{/if}
      {#each inputs as strip, n (strip.name)}
        {const channel = $derived(soundCard.wiring[n])}
        <fieldset class="flex flex-col gap-1.5" aria-label={nameOf(n)}>
          <div class="flex items-center gap-3">
            <span class="min-w-0 flex-1 truncate font-semibold">{nameOf(n)}</span>
            <select class="select select-sm w-48" aria-label={locale.t("channelOf", { n: nameOf(n) })} value={channel === undefined ? "" : String(channel)} onchange={(event) => assign(n, event.currentTarget.value)}>
              <option value="">{locale.t("notConnected")}</option>
              {#each channels as entry (entry)}<option value={String(entry)}>{locale.t("input", { n: entry + 1 })}</option>{/each}
            </select>
          </div>
          <div class="grid grid-cols-[auto_1fr] items-center gap-x-3 gap-y-1 text-xs text-base-content/70">
            <span>{locale.t("soundCard")}</span>
            <div class="h-3 overflow-hidden rounded-field bg-base-300">
              <div class="h-full bg-info" style:width="{share(channel === undefined ? undefined : soundCard.levels[channel]) * 100}%"></div>
            </div>
            <span>{profile.identity.model}</span>
            <div class="h-3"><Meter channel={n} label="{nameOf(n)} {locale.t('level')}" /></div>
          </div>
        </fieldset>
      {/each}
      <div class="flex flex-col gap-2 text-sm" aria-live="polite">
        {#if result === undefined}
          <p class="text-base-content/70">{locale.t(soundCard.checking ? "wiringChecking" : "wiringCheckHint")}</p>
        {:else if result.kind === "other"}
          <p>{locale.t("wiring.other", { n: result.wiring.map((channel, n) => `${nameOf(n)}: ${channel === undefined ? locale.t("notConnected") : locale.t("input", { n: channel + 1 })}`).join(", ") })}</p>
          <button class="btn btn-primary btn-sm self-start" onclick={() => soundCard.assign(result.wiring)}>{locale.t("takeOver")}</button>
        {:else}
          <p class="flex items-center gap-2"><span class={["status", result.kind === "fits" ? "status-success" : "status-warning"]}></span>{locale.t(`wiring.${result.kind}`)}</p>
        {/if}
      </div>
      <div class="flex gap-2">
        <button class="btn btn-sm" disabled={soundCard.checking || !device.editable} onclick={() => soundCard.check()}>
          {#if soundCard.checking}<span class="loading loading-spinner loading-xs"></span>{/if}{locale.t("wiringCheck")}
        </button>
        <button class="btn btn-ghost btn-sm" disabled={!device.editable} onclick={() => soundCard.close()}>{locale.t("soundCardClose")}</button>
      </div>
    {/if}
    {#if soundCard.problem !== undefined}<div role="alert" class="alert alert-error"><span class="break-words">{soundCard.problem}</span></div>{/if}
  </div>
</div>
