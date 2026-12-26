<script lang="ts">
  import type { DeviceProfile } from "../profiles/types.ts";
  import { device } from "./device.svelte.ts";
  import { locale } from "./locale.svelte.ts";
  import SettingsFile from "./SettingsFile.svelte";

  let { profile }: { profile: DeviceProfile } = $props();

  let dialog: HTMLDialogElement | undefined;
  let storing = $state(0);
  let name = $state("");
  const slots = $derived(profile.presets.slots.map((slot, index) => ({ ...slot, index, entry: device.presets[index] })));
  const usable = $derived(/^[\x20-\x7e]+$/.test(name) && name.trim() !== "");

  function askName(slot: number): void {
    storing = slot;
    name = device.presets[slot]?.name ?? "";
    dialog?.showModal();
  }
  async function store(): Promise<void> {
    dialog?.close();
    const label = profile.presets.slots[storing]?.label ?? "";
    if (await device.operate({ kind: "store", slot: storing, name: name.trim() }, locale.t("store"), locale.t("storeTitle", { n: label }))) device.tell(locale.t("stored", { n: label }));
  }
  async function recall(slot: number, label: string): Promise<void> {
    if (await device.operate({ kind: "recall", slot }, locale.t("recall"), `${locale.t("recall")}: ${label}`)) device.tell(locale.t("recalled", { n: label }));
  }
</script>

<SettingsFile {profile} />

<section class="rounded-box bg-base-200 p-4">
  <h2 class="mb-2 font-semibold">{locale.t("presets")}</h2>
  <ul class="gap-x-8 lg:columns-2">
    {#each slots as { index, label, kind, entry } (index)}
      {const empty = $derived(entry?.empty ?? true)}
      {const loaded = $derived(device.loaded?.slot === index)}
      <li class={["flex break-inside-avoid items-center gap-3 border-b border-base-content/10 py-1.5", loaded && "bg-base-300"]} aria-current={loaded}>
        <span class="w-9 text-right text-base-content/70 tabular-nums">{label}</span>
        <span class={["min-w-0 flex-1 truncate", empty && "text-base-content/50"]}>{empty ? locale.t("emptySlot") : kind === "factory" ? locale.t("factorySlot") : entry?.name}</span>
        {#if loaded}<span class="badge badge-primary badge-sm">{locale.t("presetLoaded")}</span>{/if}
        {#if loaded && device.loaded?.changed}<span class="badge badge-warning badge-sm">{locale.t("presetChanged")}</span>{/if}
        <button class="btn btn-sm" aria-label="{locale.t('recall')} {label}" disabled={!device.editable || empty} onclick={() => recall(index, label)}>{locale.t("recall")}</button>
        <button class={["btn btn-ghost btn-sm", kind === "factory" && "invisible"]} aria-label="{locale.t('store')} {label}" disabled={!device.editable || kind === "factory"} onclick={() => askName(index)}
          >{locale.t("store")}</button
        >
      </li>
    {/each}
  </ul>
</section>

<dialog bind:this={dialog} class="modal" aria-labelledby="store-title">
  <div class="modal-box">
    <h3 id="store-title" class="text-lg font-semibold">{locale.t("storeTitle", { n: profile.presets.slots[storing]?.label ?? "" })}</h3>
    <form
      onsubmit={(event) => {
        event.preventDefault();
        if (usable) void store();
      }}
    >
      <fieldset class="fieldset">
        <legend class="fieldset-legend">{locale.t("name")}</legend>
        <input type="text" class="input w-full" aria-label={locale.t("name")} aria-describedby="store-hint" maxlength={profile.presets.name.maxLength} bind:value={name} />
        <p id="store-hint" class="label">{locale.t("storeHint", { n: profile.presets.name.maxLength })}</p>
      </fieldset>
      <div class="modal-action">
        <button type="button" class="btn btn-ghost" onclick={() => dialog?.close()}>{locale.t("cancel")}</button>
        <button class="btn btn-primary" disabled={!usable}>{locale.t("store")}</button>
      </div>
    </form>
  </div>
  <form method="dialog" class="modal-backdrop"><button>{locale.t("dismiss")}</button></form>
</dialog>
