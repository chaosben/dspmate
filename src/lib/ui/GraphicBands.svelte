<script lang="ts">
  import { bandLevels } from "../analysis/spectrum.ts";
  import { signalPaths } from "../assistants/signal-path.ts";
  import { isNumeric } from "../catalogue/index.ts";
  import type { Items } from "../profiles/types.ts";
  import { device } from "./device.svelte.ts";
  import { locale } from "./locale.svelte.ts";
  import Slider from "./Slider.svelte";
  import { soundCard } from "./sound-card.svelte.ts";
  import { SPECTRUM_DB } from "./spectrum-scale.ts";
  import { constraintsOf } from "./strip-view.ts";

  let { path, items }: { path: string; items: Items } = $props();
  const constraint = $derived(constraintsOf(items)["gain"]);
  const short = (hz: number): string => (hz >= 1000 ? `${locale.number(hz / 1000, hz % 1000 === 0 ? 0 : hz % 100 === 0 ? 1 : 2)}k` : locale.number(hz, Number.isInteger(hz) ? 0 : 1));
  const flat = $derived(Array.from({ length: items.count }, (_, n) => device.values(`${path}.${n}`)["gain"]).every((gain) => gain === 0));

  const paths = $derived.by(() => {
    const [side, index] = path.split(".");
    return device.profile === undefined ? [] : signalPaths(device.profile, device.view, { side: side === "in" ? "input" : "output", index: Number(index) });
  });
  const live = $derived(soundCard.hears(paths));
  /** Sets the bars directly, past Svelte: 25 times a second for up to 31 bands. */
  function levels(row: HTMLElement): () => void {
    const bars = [...row.querySelectorAll<HTMLElement>("[data-bar]")];
    return soundCard.onFrame(() => {
      const spectrum = soundCard.spectrum(paths);
      const now = spectrum === undefined ? [] : bandLevels(spectrum, items.centres ?? []);
      bars.forEach((bar, n) => (bar.style.height = `${Math.min(100, Math.max(0, 100 - ((now[n] ?? SPECTRUM_DB) / SPECTRUM_DB) * 100))}%`));
    });
  }
</script>

{#if constraint !== undefined && isNumeric(constraint)}
  <div class="overflow-x-auto">
    {#key live}<div class="flex w-max min-w-full justify-between" {@attach live && levels}>
      {#each items.centres ?? [] as centre, n (centre)}
        {const gain = $derived(device.values(`${path}.${n}`)["gain"])}
        {#if typeof gain === "number"}
          <div class="flex w-10 flex-col items-center text-xs tabular-nums">
            <span class={gain === 0 ? "text-base-content/50" : ""}>{gain > 0 ? "+" : ""}{locale.number(gain, 1)}</span>
            <div class="relative h-44">
              {#if live}<span class="absolute inset-x-2 inset-y-3 rounded-field bg-base-300" aria-hidden="true"><span data-bar class="absolute inset-x-0 bottom-0 rounded-field bg-info/50"></span></span>{/if}
              <Slider
                {constraint}
                value={gain}
                vertical
                neutral={0}
                marks={[0]}
                label="{short(centre)} Hz"
                text={locale.value("geq.band.gain", constraint, gain)}
                disabled={!device.editable}
                onchange={(value, gesture) => device.set(`${path}.${n}`, { gain: value }, gesture)}
              />
            </div>
            <span>{short(centre)}</span>
          </div>
        {/if}
      {/each}
    </div>{/key}
  </div>
  <button
    class="btn btn-sm self-start"
    disabled={!device.editable || flat}
    onclick={() => device.change(Array.from({ length: items.count }, (_, n) => ({ path: `${path}.${n}`, values: { gain: 0 } })))}>{locale.t("allFlat")}</button
  >
{/if}
