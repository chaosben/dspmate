<script lang="ts">
  import { sameValue, type BlockChange, type CanonicalState } from "../catalogue/index.ts";
  import { DEVICES } from "../profiles/registry.ts";
  import type { DeviceProfile } from "../profiles/types.ts";
  import { describe, readSettings, writeSettings, type SourceDescription } from "../session/settings-file.ts";
  import ChangeTable from "./ChangeTable.svelte";
  import { device } from "./device.svelte.ts";
  import { download, timestamp } from "./download.ts";
  import { locale } from "./locale.svelte.ts";
  import TransferDialog from "./TransferDialog.svelte";

  let { profile }: { profile: DeviceProfile } = $props();

  let chooser: HTMLInputElement | undefined;
  let dialog: HTMLDialogElement | undefined;
  let loaded = $state.raw<{ state: CanonicalState; changes: readonly BlockChange[]; ignored: readonly string[]; links: boolean }>();
  let other = $state.raw<{ model: string; state: CanonicalState; description: SourceDescription }>();
  const count = $derived((loaded?.changes ?? []).reduce((sum, { values }) => sum + Object.keys(values).length, 0));

  const save = (): void => {
    download(`${profile.identity.model.replaceAll(" ", "-")}-${timestamp()}.json`, writeSettings(profile, device.view, new Date()));
  };

  async function read(file: File): Promise<void> {
    const coverage = Object.fromEntries([...device.blocks].map(([path, { fields }]) => [path, Object.fromEntries(Object.keys(fields).map((field) => [field, "write" as const]))]));
    const result = readSettings(await file.text(), profile, coverage);
    if (result.kind === "problem") {
      device.tell(locale.t(result.problem === "newer-version" ? "fileNewer" : "fileInvalid"), "error");
      return;
    }
    if (result.kind === "other-model") {
      // files of the former format carry no description; the app knows some models itself
      const known = DEVICES.find(({ manufacturer, model }) => manufacturer === result.manufacturer && model === result.model);
      const description = result.description ?? (known === undefined ? undefined : describe(await known.load()));
      const model = `${result.manufacturer} ${result.model}`;
      if (description === undefined) device.tell(locale.t("fileModel", { n: model }), "error");
      else other = { model, state: result.state, description };
      return;
    }
    const preview = device.previewRestore(result.state);
    if (preview === undefined || !preview.ok) {
      device.tell(locale.t("error.range"), "error");
      return;
    }
    const links = Object.entries(result.state).some(([path, { members }]) => members !== undefined && !sameValue(members, device.values(path)["members"]));
    loaded = { state: result.state, changes: preview.changes, ignored: result.ignored, links };
    dialog?.showModal();
  }
</script>

<section class="flex flex-wrap items-center gap-3 rounded-box bg-base-200 p-4">
  <h2 class="w-full font-semibold">{locale.t("file")}</h2>
  <button class="btn btn-sm" onclick={save}>{locale.t("saveFile")}</button>
  <button class="btn btn-sm" disabled={!device.editable} onclick={() => chooser?.click()}>{locale.t("loadFile")}</button>
  <input
    bind:this={chooser}
    type="file"
    accept=".json,application/json"
    class="hidden"
    aria-label={locale.t("loadFile")}
    onchange={(event) => {
      const file = event.currentTarget.files?.[0];
      event.currentTarget.value = "";
      if (file !== undefined) void read(file);
    }}
  />
  <span class="text-sm text-base-content/70">{locale.t("ownFiles")}</span>
</section>

<dialog bind:this={dialog} class="modal" aria-labelledby="load-title" onclose={() => (loaded = undefined)}>
  <div class="modal-box flex max-w-2xl flex-col gap-3">
    <h3 id="load-title" class="text-lg font-semibold">{locale.t("loadFile")}</h3>
    {#if loaded !== undefined}
      {#if count === 0}
        <p>{locale.t("fileSame")}</p>
      {:else}
        <p>{locale.t("fileChanges", { n: count })}. {locale.t("effect.loud")}</p>
        <ChangeTable changes={loaded.changes} />
      {/if}
      {#if loaded.ignored.length > 0}
        <details class="text-sm">
          <summary class="cursor-pointer">{locale.t("fileIgnored", { n: loaded.ignored.length })}</summary>
          <p class="max-h-32 overflow-auto pt-1 text-base-content/70">{loaded.ignored.join(", ")}</p>
        </details>
      {/if}
      {#if loaded.links}<p class="text-sm">{locale.t("fileLinks")}</p>{/if}
    {/if}
    <div class="modal-action">
      <button class="btn btn-ghost" onclick={() => dialog?.close()}>{locale.t(count === 0 ? "dismiss" : "cancel")}</button>
      {#if count > 0}
        <button
          class="btn btn-primary"
          disabled={!device.editable}
          onclick={() => {
            if (loaded !== undefined) device.restore(loaded.state);
            dialog?.close();
          }}>{locale.t("load")}</button
        >
      {/if}
    </div>
  </div>
  <form method="dialog" class="modal-backdrop"><button>{locale.t("dismiss")}</button></form>
</dialog>

{#if other !== undefined}
  <TransferDialog {profile} source={other} onclose={() => (other = undefined)} />
{/if}
