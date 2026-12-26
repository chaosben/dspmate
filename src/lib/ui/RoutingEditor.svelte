<script lang="ts">
  import { isNumeric, nearest } from "../catalogue/index.ts";
  import type { DeviceProfile, MatrixSource } from "../profiles/types.ts";
  import { device } from "./device.svelte.ts";
  import { wanted } from "./held.ts";
  import { locale } from "./locale.svelte.ts";
  import Slider from "./Slider.svelte";
  import ValueInput from "./ValueInput.svelte";

  let { profile, output }: { profile: DeviceProfile; output: number } = $props();

  const { routing } = $derived(profile.topology);
  const oneHot = $derived(routing.fields.sources?.kind === "indices" && routing.fields.sources.exclusivity === "one-hot");
  const level = $derived(routing.fields.levels?.kind === "each" && isNumeric(routing.fields.levels.of) ? routing.fields.levels.of : undefined);
  const path = $derived(`matrix.${output}`);
  const name = $derived(device.stripName({ side: "output", index: output }));
  const listOf = (field: string): readonly number[] => {
    const value = device.values(path)[field];
    return Array.isArray(value) ? value : [];
  };
  const chosen = $derived(listOf("sources"));
  const levels = $derived(listOf("levels"));
  const sourceName = (source: MatrixSource): string =>
    source.kind === "strip" ? device.stripName({ side: "input", index: source.input }) : source.of.map((index) => device.stripName({ side: "input", index })).join(" + ");
  const toggled = (n: number): number[] => (chosen.includes(n) ? chosen.filter((entry) => entry !== n) : [...chosen, n].sort((a, b) => a - b));
</script>

<section class="flex flex-col gap-4 rounded-box bg-base-200 p-4">
  <h3 class="font-semibold">{locale.t("sourcesOf", { n: name })}</h3>
  {#each routing.sources as source, n (n)}
    {const on = $derived(chosen.includes(n))}
    {const amount = $derived(levels[n])}
    <div class="flex flex-wrap items-center gap-x-4 gap-y-2">
      <label class="flex w-36 items-center gap-3">
        <input
          type={oneHot ? "radio" : "checkbox"}
          name="matrix-{output}"
          class={oneHot ? "radio" : "checkbox"}
          disabled={!device.editable}
          checked={on}
          data-on={on}
          onchange={(event) => {
            wanted(event.currentTarget);
            device.set(path, { sources: oneHot ? [n] : toggled(n) });
          }}
        />
        {sourceName(source)}
      </label>
      {#if level !== undefined && amount !== undefined}
        {const label = $derived(`${sourceName(source)} → ${name} ${locale.t("level")}`)}
        {const set = $derived((value: number, gesture?: string) => device.set(path, { levels: levels.map((old, m) => (m === n ? nearest(level, value) : old)) }, gesture))}
        <div class="flex max-w-lg min-w-60 flex-1 items-center gap-2">
          <Slider constraint={level} value={amount} {label} text={locale.value("gain", level, amount)} neutral={0} disabled={!device.editable || !on} onchange={set} />
          <ValueInput parameter="gain" constraint={level} value={amount} {label} disabled={!device.editable || !on} onchange={set} class="w-28 shrink-0" />
        </div>
      {/if}
    </div>
  {/each}
</section>
