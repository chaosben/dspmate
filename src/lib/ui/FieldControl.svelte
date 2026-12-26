<script lang="ts">
  import { BLOCK_TYPES, isNumeric, type BlockTypeId, type Constraint, type ParamId, type Value } from "../catalogue/index.ts";
  import DelayUnit from "./DelayUnit.svelte";
  import { device } from "./device.svelte.ts";
  import { wanted, wantedOption } from "./held.ts";
  import { locale } from "./locale.svelte.ts";
  import Slider from "./Slider.svelte";
  import { repairValue } from "./strip-view.ts";
  import ValueInput from "./ValueInput.svelte";
  import { wheelSteps } from "./wheel.ts";

  interface Props {
    path: string;
    type: BlockTypeId;
    field: string;
    constraint: Constraint;
    /** Bends a wanted value, e.g. a tool rule. */
    bend?: (field: string, wanted: number) => number;
    /** In a table the column names it; the label is then for screen readers only. */
    bare?: string;
  }
  let { path, type, field, constraint, bend = (_field, wanted) => wanted, bare }: Props = $props();

  const id = $props.id();
  const parameter = $derived((BLOCK_TYPES[type] as Readonly<Record<string, ParamId>>)[field] ?? "gain");
  const name = $derived(locale.parameter(parameter));
  const label = $derived(bare === undefined ? name : `${bare} ${name}`);
  const value = $derived(device.values(path)[field]);
  const writable = $derived(device.coverage(path, field) === "write");
  const disabled = $derived(!device.editable || !writable);
  const neutral = $derived(parameter.endsWith("gain") || parameter === "comp.makeup" ? 0 : undefined);

  const repaired = $derived(isNumeric(constraint) ? repairValue(parameter, constraint) : 0);

  const set = (next: Value, gesture?: string): void => device.set(path, { [field]: next }, gesture);
  const slide = (next: number, gesture?: string): void => set(bend(field, next), gesture);
  /** The next option down the list, or up. A source is chosen by hand only: a stray notch must not start a noise. */
  function turnOptions(options: readonly string[]): ((count: number, gesture: string) => void) | undefined {
    if (disabled || parameter === "input.source") return undefined;
    return (count, gesture) => {
      const next = options[options.indexOf(String(value)) - Math.sign(count)];
      if (next !== undefined) set(next, gesture);
    };
  }
  /** Two or three short options are quicker to hit side by side. */
  const sideBySide = $derived(constraint.kind === "enum" && constraint.values.length <= 3 && bare === undefined);
</script>

{#snippet control()}
  {#if value === undefined}
    <div class="flex flex-wrap items-center gap-2">
      <span class="text-warning" title={locale.t("invalidValue")}>{locale.t("invalid")}</span>
      {#if isNumeric(constraint) && writable}
        <button class="btn btn-sm" {disabled} onclick={() => set(repaired)}>{locale.t("setTo", { value: locale.value(parameter, constraint, repaired) })}</button>
      {/if}
    </div>
  {:else if isNumeric(constraint) && typeof value === "number"}
    <div class="flex w-full items-center gap-2">
      {#if bare === undefined}
        <Slider {constraint} {value} {label} {disabled} {neutral} text={locale.value(parameter, constraint, value)} onchange={slide} />
      {/if}
      <ValueInput {parameter} {constraint} {value} {label} {disabled} onchange={slide} class={bare === undefined ? "w-28 shrink-0" : "w-22 px-2"} />
      {#if parameter === "delay.time"}<DelayUnit />{/if}
    </div>
  {:else if constraint.kind === "enum" && sideBySide}
    <div class="join" role="radiogroup" aria-label={label}>
      {#each constraint.values as option (option)}
        <input type="radio" name="{id}-option" class="btn join-item btn-sm" aria-label={locale.option(option)} {disabled} checked={value === option} data-on={value === option} onchange={(event) => wanted(event.currentTarget) && set(option)} />
      {/each}
    </div>
  {:else if constraint.kind === "enum"}
    <select
      class={["select select-sm", bare === undefined ? "w-full max-w-64" : "w-36"]}
      aria-label={label}
      {disabled}
      value={String(value)}
      onchange={(event) => set(wantedOption(event.currentTarget, String(value)))}
      {@attach wheelSteps(() => turnOptions(constraint.values))}
    >
      {#each constraint.values as option (option)}<option value={option}>{locale.option(option)}</option>{/each}
    </select>
  {:else if constraint.kind === "boolean"}
    <input type="checkbox" class="toggle" aria-label={label} {disabled} checked={value === true} onchange={(event) => set(wanted(event.currentTarget))} />
  {:else if constraint.kind === "text" && !writable}
    <span class="truncate">{String(value).trim() || "–"}</span>
  {:else if constraint.kind === "text"}
    <input
      type="text"
      class="input input-sm w-full max-w-48"
      aria-label={label}
      maxlength={constraint.maxLength}
      {disabled}
      value={String(value)}
      onkeydown={(event) => event.key === "Enter" && event.currentTarget.blur()}
      onchange={(event) => set(event.currentTarget.value)}
    />
  {/if}
{/snippet}

{#if bare === undefined}
  <div class="flex min-w-0 flex-col gap-1">
    <span class="text-sm text-base-content/70">{name}</span>
    {@render control()}
    {#if !writable}<span class="text-xs text-base-content/70">{locale.t("readOnlyField")}</span>{/if}
  </div>
{:else}
  {@render control()}
{/if}
