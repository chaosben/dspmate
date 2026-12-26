<script lang="ts">
  import { BLOCK_TYPES, type CanonicalState } from "../catalogue/index.ts";
  import type { StripRef } from "../protocol/driver.ts";
  import type { DeviceProfile } from "../profiles/types.ts";
  import type { SourceDescription } from "../session/settings-file.ts";
  import { sameChannels, transfer, type LeftReason, type TransferNote } from "../session/transfer.ts";
  import ChangeTable from "./ChangeTable.svelte";
  import { device } from "./device.svelte.ts";
  import { locale } from "./locale.svelte.ts";
  import type { MessageKey } from "./messages.ts";
  import { valueText } from "./value-text.ts";

  type Source = { readonly model: string; readonly state: CanonicalState; readonly description: SourceDescription };
  let { profile, source, onclose }: { profile: DeviceProfile; source: Source; onclose: () => void } = $props();

  const SIDES = ["inputs", "outputs"] as const;
  const REASONS: Readonly<Record<LeftReason, MessageKey>> = {
    "no-counterpart": "left.noCounterpart", "no-option": "left.noOption", "read-only": "left.readOnly", "no-free-band": "left.noFreeBand",
    "one-equalizer": "left.oneEqualizer", "cannot-switch-off": "left.cannotSwitchOff", routing: "left.routing",
  };
  let channels = $derived(sameChannels(source.description, profile));
  let levels = $state(false);
  let dynamics = $state(false);

  const coverage = $derived(Object.fromEntries([...device.blocks].map(([path, { fields }]) => [path, Object.fromEntries(Object.keys(fields).map((field) => [field, device.coverage(path, field) ?? "never"]))])));
  const result = $derived(transfer(source, profile, coverage, { ...channels, levels, dynamics }));
  const preview = $derived(device.previewRestore(result.state));
  const changes = $derived(preview?.ok ? preview.changes : []);
  const count = $derived(changes.reduce((sum, { values }) => sum + Object.keys(values).length, 0));

  const coupled = $derived(SIDES.some((side) => channels[side].some((from, index) => from !== undefined && device.coupledWith({ side: side === "inputs" ? "input" : "output", index }).length > 1)));

  function sourceName(side: (typeof SIDES)[number], index: number): string {
    const name = source.state[`${side === "inputs" ? "in" : "out"}.${index}.name`]?.["name"];
    const plain = locale.t(side === "inputs" ? "inputNumber" : "outputNumber", { n: index + 1 });
    return typeof name === "string" && name.trim() !== "" ? `${plain} (${name.trim()})` : plain;
  }
  function choose(side: (typeof SIDES)[number], index: number, value: string): void {
    channels = { ...channels, [side]: channels[side].map((from, n) => (n === index ? (value === "" ? undefined : Number(value)) : from)) };
  }
  function noteText({ strip, block, type, parameter, from }: TransferNote): string {
    const [id = "", band] = block.split(".");
    const parts = [device.stripName(strip as StripRef), locale.block(id === "highPass" || id === "lowPass" ? id : type === "peqBand" ? "peq" : type === "geqBand" ? "geq" : type)];
    if (band !== undefined) parts.push(locale.t(type === "filterCell" ? "cell" : "band", { n: Number(band) + 1 }));
    if (parameter !== undefined && type !== "matrixRow") {
      const field = Object.entries(BLOCK_TYPES[type]).find(([, id]) => id === parameter)?.[0] ?? "";
      parts.push(locale.parameter(parameter) + (from === undefined ? "" : ` ${valueText(type, field, undefined, from)}`));
    }
    return parts.join(" · ");
  }
</script>

<dialog class="modal" aria-labelledby="transfer-title" {@attach (dialog) => dialog.showModal()} {onclose}>
  <div class="modal-box flex max-h-[92vh] max-w-3xl flex-col gap-3">
    <h3 id="transfer-title" class="text-lg font-semibold">{locale.t("transferTitle", { a: source.model, b: `${profile.identity.manufacturer} ${profile.identity.model}` })}</h3>
    <div class="grid gap-x-8 gap-y-2 sm:grid-cols-2">
      {#each SIDES as side (side)}
        <fieldset class="flex flex-col gap-1">
          <legend class="pb-1 text-sm text-base-content/70">{locale.t(side)}</legend>
          {#each profile.topology[side] as { name }, index (name)}
            {const label = $derived(device.stripName({ side: side === "inputs" ? "input" : "output", index }))}
            <label class="flex items-center gap-2 text-sm">
              <span class="w-24 shrink-0 truncate">{label}</span>
              <select class="select select-sm" value={String(channels[side][index] ?? "")} onchange={(event) => choose(side, index, event.currentTarget.value)}>
                <option value="">{locale.t("transferKeep")}</option>
                {#each { length: source.description[side] }, n (n)}<option value={String(n)}>{sourceName(side, n)}</option>{/each}
              </select>
            </label>
          {/each}
        </fieldset>
      {/each}
    </div>
    <div class="flex flex-col gap-1 text-sm">
      <label class="flex items-center gap-2"><input type="checkbox" class="checkbox checkbox-sm" bind:checked={levels} />{locale.t("transferLevels")}</label>
      <label class="flex items-center gap-2"><input type="checkbox" class="checkbox checkbox-sm" bind:checked={dynamics} />{locale.t("transferDynamics")}</label>
      <p class="text-base-content/70">{locale.t("transferReference")}</p>
    </div>

    {#if coupled}<p class="text-sm">{locale.t("transferCoupled")}</p>{/if}
    {#if preview !== undefined && !preview.ok}
      <p class="text-error">{locale.t("error.range")}</p>
    {:else if count === 0}
      <p>{locale.t("transferSame")}</p>
    {:else}
      <p>{locale.t("fileChanges", { n: count })}. {locale.t("effect.loud")}</p>
      <ChangeTable {changes} />
    {/if}
    {#if result.limited.length > 0}
      <details class="text-sm">
        <summary class="cursor-pointer">{locale.t("transferLimited", { n: result.limited.length })}</summary>
        <ul class="max-h-40 list-disc overflow-auto pt-1 pl-5">
          {#each result.limited as note (`${note.path}.${note.field}`)}
            {const block = $derived(device.blocks.get(note.path))}
            <li>{noteText(note)} → {valueText(note.type, note.field, block?.fields[note.field], note.to)}</li>
          {/each}
        </ul>
      </details>
    {/if}
    {#if result.left.length > 0}
      <details class="text-sm" open={result.left.length <= 6}>
        <summary class="cursor-pointer">{locale.t("transferLeft", { n: result.left.length })}</summary>
        <ul class="max-h-40 list-disc overflow-auto pt-1 pl-5">
          {#each result.left as note, n (n)}<li>{noteText(note)} <span class="text-base-content/70">– {locale.t(REASONS[note.reason])}</span></li>{/each}
        </ul>
      </details>
    {/if}
    <p class="text-sm text-base-content/70">{locale.t("transferNever")}</p>

    <form method="dialog" class="modal-action mt-0">
      <button class="btn btn-ghost">{locale.t("cancel")}</button>
      <button class="btn btn-primary" disabled={!device.editable || count === 0} onclick={() => device.restore(result.state)}>{locale.t("transferDo")}</button>
    </form>
  </div>
  <form method="dialog" class="modal-backdrop"><button>{locale.t("dismiss")}</button></form>
</dialog>
