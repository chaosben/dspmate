<script lang="ts">
  import type { StripRef } from "../protocol/driver.ts";
  import type { DeviceProfile, Strip } from "../profiles/types.ts";
  import ChannelRow from "./ChannelRow.svelte";
  import { device } from "./device.svelte.ts";
  import { locale } from "./locale.svelte.ts";
  import { feeding, lanes, type LanePart } from "./routing-lines.ts";

  interface Props {
    profile: DeviceProfile;
    at: StripRef;
    /** Room for the list; `undefined` where the page scrolls anyway. */
    height: number | undefined;
    onchoose: (strip: StripRef) => void;
    onrouting: (output: number) => void;
  }
  let { profile, at, height, onchoose, onrouting }: Props = $props();

  const { inputs, outputs, routing } = $derived(profile.topology);
  const fed = $derived(
    outputs.map((_, k) => {
      const chosen = device.values(`matrix.${k}`)["sources"];
      return feeding(routing, Array.isArray(chosen) ? chosen : []);
    }),
  );
  const rows = $derived(lanes(inputs.length, fed));
  /** Lines stay apart by their letter as well, not by colour alone. */
  const COLOURS = ["bg-primary text-primary-content", "bg-secondary text-secondary-content", "bg-accent text-accent-content", "bg-info text-info-content"];
  const colour = (input: number): string => COLOURS[input % COLOURS.length] ?? "";
  const letter = (input: number): string => String.fromCharCode(65 + input);
  const LANE = 10;
  const ROW = { normal: 60, dense: 45 };
  /** Rows shrink one step before the list has to scroll: a 4-in/8-out unit has twelve of them. */
  const dense = $derived(height !== undefined && height < rows.length * ROW.normal + 72);
</script>

{#snippet gutter(parts: readonly LanePart[], between = false)}
  {const count = $derived(parts.filter(({ joins }) => joins).length)}
  {const step = $derived(Math.min(18, (dense ? ROW.dense : ROW.normal) / Math.max(1, count)))}
  {const size = $derived(Math.min(16, step))}
  {const joined = $derived(parts.flatMap(({ joins }, lane) => (joins ? [lane] : [])))}
  {#each parts as { up, down, joins }, lane (lane)}
    {const x = $derived(4 + lane * LANE)}
    <!-- branches of one row keep apart, or one would hide the other -->
    {const shift = $derived(joins ? (joined.indexOf(lane) - (joined.length - 1) / 2) * step : 0)}
    {#if between ? down : up || down}
      <span class={["absolute w-0.5", colour(lane)]} style:left="{x}px" style:top={between || up ? "0" : `calc(50% + ${shift - 1}px)`} style:bottom={between || down ? "0" : `calc(50% - ${shift + 1}px)`}></span>
    {/if}
    {#if joins && !between}
      <span class={["absolute right-0 h-0.5 -translate-y-1/2", colour(lane)]} style:left="{x}px" style:top="calc(50% + {shift}px)"></span>
      <span class={["absolute right-0 flex -translate-y-1/2 items-center justify-center rounded-full font-bold", colour(lane)]} style:top="calc(50% + {shift}px)" style:width="{size}px" style:height="{size}px" style:font-size="{size * 0.625}px">{letter(lane)}</span>
    {/if}
  {/each}
{/snippet}

{#snippet side(title: string, strips: readonly Strip[], of: StripRef["side"], first: number)}
  <div class="flex items-stretch">
    <div class="relative shrink-0" style:width="{LANE * inputs.length + 24}px" aria-hidden="true">
      {#if first > 0}{@render gutter(rows[first - 1] ?? [], true)}{/if}
    </div>
    <h2 class={["pl-2 text-sm font-semibold text-base-content/70", !dense && "py-0.5"]}>{title}</h2>
    {#if of === "input"}<p class="ml-auto self-center truncate pl-3 text-xs text-base-content/70">{locale.t(profile.meters.reference === "none" ? "meterRelative" : "meterFullScale")}</p>{/if}
  </div>
  {#each strips as strip, index (strip.name)}
    {const ref = $derived({ side: of, index })}
    {const sources = $derived(of === "output" ? (fed[index] ?? []) : [])}
    <div class={["flex flex-1 items-stretch md:max-h-22", dense ? "min-h-[45px]" : "min-h-15"]}>
      {#if of === "output"}
        {const text = $derived(locale.t("routingOf", { n: device.stripName(ref), s: sources.map((input) => device.stripName({ side: "input", index: input })).join(" + ") || locale.t("notRouted") }))}
        <button class="relative shrink-0 cursor-pointer rounded-field hover:bg-base-200" style:width="{LANE * inputs.length + 24}px" aria-label={text} title={text} onclick={() => onrouting(index)}>
          {@render gutter(rows[first + index] ?? [])}
        </button>
      {:else}
        <div class="relative shrink-0" style:width="{LANE * inputs.length + 24}px" aria-hidden="true">{@render gutter(rows[first + index] ?? [])}</div>
      {/if}
      <div class={["flex min-w-0 flex-1 pl-1", dense ? "py-px" : "py-0.5"]}>
        <ChannelRow {strip} {dense} at={ref} chosen={at.side === of && at.index === index} onchoose={() => onchoose(ref)} />
      </div>
    </div>
  {/each}
{/snippet}

<div class="flex min-h-full flex-col">
  {@render side(locale.t("inputs"), inputs, "input", 0)}
  {@render side(locale.t("outputs"), outputs, "output", inputs.length)}
</div>
