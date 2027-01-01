<script lang="ts">
  import { rangeText, type Advice, type FrequencyGuide, type GuideZone } from "./frequency-guides.ts";
  import { locale } from "./locale.svelte.ts";

  /** What to do in which range, as a bar above a frequency response. */
  interface Props {
    guide: FrequencyGuide;
    xOf: (frequency: number) => number;
    /** Of the whole drawing; the tooltip stays within. */
    width: number;
    /** The zone explained in the tooltip: under the mouse, reached by keyboard, or tapped. */
    pointed: GuideZone | undefined;
    /** The zone a click keeps marked, without the tooltip, which would cover the curve. */
    held: GuideZone | undefined;
  }
  let { guide, xOf, width, pointed = $bindable(), held = $bindable() }: Props = $props();

  const LOOK: Readonly<Record<Advice, { readonly colour: string; readonly icon: string }>> = {
    boost: { colour: "bg-success text-success-content", icon: "icon-[material-symbols-light--arrow-upward]" },
    cut: { colour: "bg-warning text-warning-content", icon: "icon-[material-symbols-light--arrow-downward]" },
    keep: { colour: "bg-base-100 text-base-content", icon: "icon-[material-symbols-light--equal]" },
    remove: { colour: "bg-base-content/20 text-base-content", icon: "icon-[material-symbols-light--close]" },
  };

  const id = $props.id();
  const TIP = 340;
  const tipWidth = $derived(Math.min(TIP, width - 16));
  const tipLeft = $derived(pointed === undefined ? 0 : Math.min(width - tipWidth - 8, Math.max(8, (xOf(pointed.from) + xOf(pointed.to) - tipWidth) / 2)));
</script>

<div role="group" aria-label={locale.t(guide.name)}>
  {#each guide.zones as zone (zone.from)}
    {const word = $derived(locale.t(`advice.${zone.advice}`))}
    <!-- a word that does not fit wraps out of sight, the symbol stays -->
    <button
      class={[
        "absolute top-1 flex h-5 cursor-help flex-wrap items-center justify-center gap-x-0.5 overflow-hidden rounded-selector text-[11px] leading-5 font-semibold",
        LOOK[zone.advice].colour,
        (pointed ?? held) === zone && "ring-2 ring-base-content ring-inset",
      ]}
      style:left="{xOf(zone.from) + 1}px"
      style:width="{Math.max(0, xOf(zone.to) - xOf(zone.from) - 2)}px"
      aria-label="{rangeText(zone, locale.number)}: {word}"
      aria-pressed={held === zone}
      aria-describedby={pointed === zone ? id : undefined}
      onpointerenter={(event) => event.pointerType === "mouse" && (pointed = zone)}
      onpointerleave={(event) => event.pointerType === "mouse" && (pointed = undefined)}
      onfocus={(event) => event.currentTarget.matches(":focus-visible") && (pointed = zone)}
      onblur={() => pointed === zone && (pointed = undefined)}
      onkeydown={(event) => event.key === "Escape" && (pointed = undefined)}
      onpointerup={(event) => event.pointerType !== "mouse" && (pointed = held === zone ? undefined : zone)}
      onclick={() => (held = held === zone ? undefined : zone)}
    >
      <span class={["size-5 shrink-0", LOOK[zone.advice].icon]}></span><span class="whitespace-nowrap">{word}</span>
    </button>
  {/each}
  {#if pointed !== undefined}
    <!-- lets the pointer through to the curve -->
    <div {id} role="tooltip" class="pointer-events-none absolute top-8 z-10 rounded-box border border-base-content/20 bg-base-100 px-3 py-2 text-sm shadow-lg" style:left="{tipLeft}px" style:width="{tipWidth}px">
      <strong>{rangeText(pointed, locale.number)}</strong><br />
      {locale.t(pointed.text)}
    </div>
  {/if}
</div>
