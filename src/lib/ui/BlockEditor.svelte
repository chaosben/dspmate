<script lang="ts">
  import { sameValue, type BlockPath, type BlockValues } from "../catalogue/index.ts";
  import type { Slot } from "../profiles/types.ts";
  import BlockEditor from "./BlockEditor.svelte";
  import { device } from "./device.svelte.ts";
  import FieldControl from "./FieldControl.svelte";
  import GraphicBands from "./GraphicBands.svelte";
  import { wanted } from "./held.ts";
  import { locale } from "./locale.svelte.ts";
  import Notches from "./Notches.svelte";
  import ParametricBands from "./ParametricBands.svelte";
  import { activeMembers, bent, blockOf, constraintsOf } from "./strip-view.ts";

  interface Props {
    slot: Slot;
    /** `in.0`, `out.3` or `system`. */
    prefix: string;
    /** A group's member sits inside its card. */
    nested?: boolean;
    selected?: BlockPath | undefined;
  }
  let { slot, prefix, nested = false, selected = $bindable() }: Props = $props();

  const block = $derived(blockOf(slot));
  const path = $derived(`${prefix}.${block.id}`);
  const values = $derived(device.values(path));
  const { items, bypass } = $derived(block);
  /** The card's switch: a bypass flag, or a flag that says the opposite. A filter's `bypass` slope is an option of its selector. */
  const flag = $derived(bypass?.value === true ? bypass.field : "active" in constraintsOf(block) ? "active" : undefined);
  const flagOn = $derived(flag === "active");
  const fields = $derived(Object.entries(constraintsOf(block)).filter(([field]) => field !== flag));
  const cell = $derived(block.type === "filterCell" ? Number(block.id.split(".").at(-1)) + 1 : undefined);
  const title = $derived(cell !== undefined ? locale.t("cell", { n: cell }) : locale.block(block.id === "highPass" || block.id === "lowPass" ? block.id : block.type));

  const basic = $derived<BlockValues | undefined>(block.basic?.values);
  const isBasic = $derived(Object.entries(basic ?? {}).every(([field, value]) => sameValue(values[field], value)));
  /** A limiter often protects loudspeakers: say what is gone afterwards. */
  const resetHint = $derived(locale.t(block.type === "limiter" ? "resetLimiterHint" : block.type === "compressor" ? "resetCompressorHint" : "resetHint"));

  const bend = (field: string, wanted: number): number => bent(block, values, field, wanted);
</script>

<section class={["@container flex min-w-0 flex-col gap-4", nested ? "border-t border-base-content/10 pt-4" : "rounded-box bg-base-200 p-4"]}>
  <header class="flex flex-wrap items-center gap-3">
    <h3 class="font-semibold">{title}</h3>
    {#if block.label !== undefined && block.label !== title}<span class="text-sm text-base-content/70">{block.label}</span>{/if}
    {#if flag !== undefined}
      <label class="ml-auto flex items-center gap-2">
        <span class="text-sm">{locale.t("active")}</span>
        <input
          type="checkbox"
          class="toggle"
          aria-label="{title} {locale.t('active')}"
          checked={values[flag] === flagOn}
          disabled={!device.editable}
          onchange={(event) => device.set(path, { [flag]: wanted(event.currentTarget) === flagOn })}
        />
      </label>
    {/if}
  </header>

  {#if fields.length > 0}
    <div class="grid grid-cols-1 gap-x-8 gap-y-3 @xl:grid-cols-2 @6xl:grid-cols-4">
      {#each fields as [field, constraint] (field)}
        <FieldControl {path} type={block.type} {field} {constraint} {bend} />
      {/each}
    </div>
  {/if}

  {#if basic !== undefined}
    <button class="btn btn-sm self-start" aria-label="{title}: {locale.t('reset')}" title={resetHint} disabled={!device.editable || isBasic} onclick={() => device.change([{ path, values: basic }])}
      >{locale.t("reset")}</button
    >
  {/if}

  {#if items?.type === "geqBand"}
    <GraphicBands {path} {items} />
  {:else if items?.type === "peqBand"}
    <ParametricBands {path} {items} bind:selected />
  {:else if items?.type === "feedbackNotch"}
    <Notches {path} {items} input={Number(prefix.split(".")[1])} />
  {/if}

  {#each activeMembers(slot, values) as member (member.id)}
    <BlockEditor slot={member} {prefix} nested bind:selected />
  {/each}
</section>
