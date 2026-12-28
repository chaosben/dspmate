<script lang="ts">
  import { onMount } from "svelte";
  import type { DeviceProfile } from "../profiles/types.ts";
  import { device } from "./device.svelte.ts";
  import { locale } from "./locale.svelte.ts";
  import Meter from "./Meter.svelte";
  import { ROOM_ID, soundCard, type Way } from "./sound-card.svelte.ts";

  /** The audio interface: where it listens, choosing it, and which of its channels carries what. */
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
  const WAYS: readonly Way[] = ["cable", "microphone"];
  const microphone = $derived(soundCard.way === "microphone");
</script>

{#snippet level(channel: number | undefined)}
  <span>{locale.t("soundCard")}</span>
  <div class="h-3 overflow-hidden rounded-field bg-base-300">
    <div class="h-full bg-info" style:width="{share(channel === undefined ? undefined : soundCard.levels[channel]) * 100}%"></div>
  </div>
{/snippet}
{#snippet gain(channel: number | undefined)}
  {const verdict = $derived(channel === undefined ? undefined : soundCard.gains[channel])}
  {#if verdict !== undefined}
    <p class="flex items-baseline gap-2 text-sm"><span class={["status", verdict === "fits" ? "status-success" : verdict === "clipped" ? "status-error" : "status-warning"]}></span>{locale.t(`gain.${verdict}`)}</p>
  {/if}
{/snippet}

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
    <div class="join w-full" role="group" aria-label={locale.t("listenBy")}>
      {#each WAYS as way (way)}
        <button class={["btn join-item btn-sm flex-1", soundCard.way === way && "btn-primary"]} aria-pressed={soundCard.way === way} disabled={!device.editable} onclick={() => soundCard.listenBy(way)}>{locale.t(`way.${way}`)}</button>
      {/each}
    </div>
    <p class="text-sm">{locale.t(`way.${soundCard.way}Hint`)}</p>
    {#if !soundCard.available && !device.demo}
      <div role="alert" class="alert alert-warning">{locale.t("noAudio")}</div>
    {:else if source === undefined}
      <ul class="list-disc space-y-1 pl-5 text-sm">
        {#if microphone}
          <li>{locale.t("microphonePlace")}</li>
          <li><strong>{locale.t("microphonePhantom")}</strong> {locale.t("microphonePhantomWhy")}</li>
          <li>{locale.t("microphoneAlone")}</li>
          <li>{locale.t("microphoneAny")}</li>
        {:else}
          <li>{locale.t("wiringLine")}</li>
          <li><strong>{locale.t("wiringPhantom")}</strong> {locale.t("wiringPhantomWhy")}</li>
        {/if}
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
      {#if microphone}
        <fieldset class="flex flex-col gap-1.5" aria-label={locale.t("way.microphone")}>
          <div class="flex items-center gap-3">
            <span class="min-w-0 flex-1 truncate font-semibold">{locale.t("way.microphone")}</span>
            <select class="select select-sm w-48" aria-label={locale.t("channelOf", { n: locale.t("way.microphone") })} disabled={!device.editable} value={String(soundCard.microphone)} onchange={(event) => soundCard.assignMicrophone(Number(event.currentTarget.value))}>
              {#each channels as entry (entry)}<option value={String(entry)}>{locale.t("input", { n: entry + 1 })}</option>{/each}
            </select>
          </div>
          <div class="grid grid-cols-[auto_1fr] items-center gap-x-3 gap-y-1 text-xs text-base-content/70">{@render level(soundCard.microphone)}</div>
          {@render gain(soundCard.microphone)}
        </fieldset>
      {:else}
        {#if source.channelCount < inputs.length}<p class="text-sm text-warning">{locale.t("fewChannels", { a: source.channelCount, b: inputs.length })}</p>{/if}
        {#each inputs as strip, n (strip.name)}
          {const channel = $derived(soundCard.wiring[n])}
          <fieldset class="flex flex-col gap-1.5" aria-label={nameOf(n)}>
            <div class="flex items-center gap-3">
              <span class="min-w-0 flex-1 truncate font-semibold">{nameOf(n)}</span>
              <select class="select select-sm w-48" aria-label={locale.t("channelOf", { n: nameOf(n) })} disabled={!device.editable} value={channel === undefined ? "" : String(channel)} onchange={(event) => assign(n, event.currentTarget.value)}>
                <option value="">{locale.t("notConnected")}</option>
                {#each channels as entry (entry)}<option value={String(entry)}>{locale.t("input", { n: entry + 1 })}</option>{/each}
              </select>
            </div>
            <div class="grid grid-cols-[auto_1fr] items-center gap-x-3 gap-y-1 text-xs text-base-content/70">
              {@render level(channel)}
              <span>{profile.identity.model}</span>
              <div class="h-3"><Meter channel={n} label="{nameOf(n)} {locale.t('level')}" /></div>
            </div>
            {@render gain(channel)}
          </fieldset>
        {/each}
      {/if}
      <div class="flex gap-2">
        <button class="btn btn-ghost btn-sm" disabled={!device.editable} onclick={() => soundCard.close()}>{locale.t("soundCardClose")}</button>
      </div>
    {/if}
    {#if soundCard.problem !== undefined}<div role="alert" class="alert alert-error"><span class="break-words">{soundCard.problem}</span></div>{/if}
  </div>
</div>
