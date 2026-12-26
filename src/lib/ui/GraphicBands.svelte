<script lang="ts">
  import { isNumeric } from "../catalogue/index.ts";
  import type { Items } from "../profiles/types.ts";
  import { device } from "./device.svelte.ts";
  import { locale } from "./locale.svelte.ts";
  import Slider from "./Slider.svelte";
  import { constraintsOf } from "./strip-view.ts";

  let { path, items }: { path: string; items: Items } = $props();
  const constraint = $derived(constraintsOf(items)["gain"]);
  const short = (hz: number): string => (hz >= 1000 ? `${locale.number(hz / 1000, hz % 1000 === 0 ? 0 : hz % 100 === 0 ? 1 : 2)}k` : locale.number(hz, Number.isInteger(hz) ? 0 : 1));
  const flat = $derived(Array.from({ length: items.count }, (_, n) => device.values(`${path}.${n}`)["gain"]).every((gain) => gain === 0));
</script>

{#if constraint !== undefined && isNumeric(constraint)}
  <div class="overflow-x-auto">
    <div class="flex w-max min-w-full justify-between">
      {#each items.centres ?? [] as centre, n (centre)}
        {const gain = $derived(device.values(`${path}.${n}`)["gain"])}
        {#if typeof gain === "number"}
          <div class="flex w-10 flex-col items-center text-xs tabular-nums">
            <span class={gain === 0 ? "text-base-content/50" : ""}>{gain > 0 ? "+" : ""}{locale.number(gain, 1)}</span>
            <div class="h-44">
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
    </div>
  </div>
  <button
    class="btn btn-sm self-start"
    disabled={!device.editable || flat}
    onclick={() => device.change(Array.from({ length: items.count }, (_, n) => ({ path: `${path}.${n}`, values: { gain: 0 } })))}>{locale.t("allFlat")}</button
  >
{/if}
