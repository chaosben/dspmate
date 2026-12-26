<script lang="ts">
  import { isNumeric } from "../catalogue/index.ts";
  import type { StripRef } from "../protocol/driver.ts";
  import type { Strip } from "../profiles/types.ts";
  import { device, pathOf } from "./device.svelte.ts";
  import { locale } from "./locale.svelte.ts";
  import Meter from "./Meter.svelte";
  import Slider from "./Slider.svelte";
  import { constraintsOf, findBlock, repairValue } from "./strip-view.ts";
  import ValueInput from "./ValueInput.svelte";

  interface Props {
    strip: Strip;
    at: StripRef;
    chosen: boolean;
    dense?: boolean;
    onchoose: () => void;
  }
  let { strip, at, chosen, dense = false, onchoose }: Props = $props();

  const path = $derived(pathOf(at));
  const name = $derived(device.stripName(at));
  const constraint = $derived.by(() => {
    const block = findBlock(strip, "gain");
    return block === undefined ? undefined : constraintsOf(block)["gain"];
  });
  const gain = $derived(device.values(`${path}.gain`)["gain"]);
  const repaired = $derived(constraint !== undefined && isNumeric(constraint) ? repairValue("gain", constraint) : 0);
  const muted = $derived(device.values(`${path}.mute`)["muted"] === true);
  const channel = $derived(at.side === "input" ? at.index : at.index + (device.profile?.topology.inputs.length ?? 0));
  const label = $derived(`${name} ${locale.parameter("gain")}`);
  const coupled = $derived(device.coupledWith(at));
  const limiter = $derived(device.profile?.meters.limiting ?? "none");
  const limiting = $derived(at.side === "output" && device.meters.limiting[at.index] === true);
  const set = (value: number, gesture?: string): void => device.set(`${path}.gain`, { gain: value }, gesture);
</script>

<!-- never base-300 behind it: that is the colour of the fader's groove -->
<article class={["relative flex min-w-0 flex-1 flex-col justify-center rounded-field border-2 px-2", !dense && "gap-0.5 pb-0.5", chosen ? "border-primary bg-primary/15" : "border-transparent bg-base-200 hover:bg-base-content/10"]} aria-label={name}>
  <div class="flex items-center gap-2">
    <!-- its ::after covers the row, so a click beside the controls chooses the channel -->
    <button class="min-w-0 flex-1 truncate text-left font-semibold after:absolute after:inset-0" aria-pressed={chosen} title={name === strip.name ? undefined : strip.name} onclick={onchoose}>{name}</button>
    <!-- the lamp keeps its place while dark, so nothing moves when it lights up; a unit that does not report it has none -->
    {#if at.side === "output" && limiter !== "none"}
      <span class={["badge badge-sm font-semibold max-2xl:px-1", limiting ? "badge-warning" : "badge-ghost opacity-40"]} title={locale.t(limiter === "limiter" ? (limiting ? "limiting" : "limiterIdle") : limiting ? "dynamicsActing" : "dynamicsIdle")}>LIM</span>
    {/if}
    {#if coupled.length > 1}
      <span
        class="z-1 flex items-center gap-0.5 text-xs text-base-content/70"
        title={locale.t("linkedWith", { n: coupled.filter((n) => n !== at.index).map((n) => device.stripName({ side: at.side, index: n })).join(", ") })}
        ><span class="icon-[material-symbols-light--link] size-4"></span><span class="max-2xl:sr-only">{coupled.map((n) => n + 1).join("+")}</span></span
      >
    {/if}
    {#if constraint !== undefined && isNumeric(constraint) && typeof gain === "number"}
      <ValueInput parameter="gain" {constraint} value={gain} {label} disabled={!device.editable} onchange={set} class={["z-1 w-20 px-2 2xl:w-24", dense ? "h-5.5" : "h-7"]} />
    {:else if constraint !== undefined && isNumeric(constraint)}
      <button class="btn btn-xs btn-warning z-1" title={locale.t("invalidValue")} disabled={!device.editable} onclick={() => set(repaired)}>{locale.t("setTo", { value: locale.value("gain", constraint, repaired) })}</button>
    {/if}
    <button
      class={["btn btn-square btn-sm z-1", dense ? "size-5.5" : "size-7", muted ? "btn-error" : "btn-ghost"]}
      aria-pressed={muted}
      aria-label="{name} {locale.t('mute')}"
      title={locale.t(muted ? "unmute" : "mute")}
      disabled={!device.editable}
      onclick={() => device.set(`${path}.mute`, { muted: !muted })}
    >
      {#if muted}<span class="icon-[material-symbols-light--volume-off-outline] size-6"></span>{:else}<span class="icon-[material-symbols-light--volume-up-outline] size-6"></span>{/if}
    </button>
  </div>
  <!-- the fader runs on its meter: one line for both; the meter stays a sibling so screen readers still find it -->
  <div class={["relative z-1 max-h-6 flex-1", dense ? "min-h-4" : "min-h-5.5"]}>
    <div class="absolute inset-x-2 inset-y-[3px]"><Meter {channel} label="{name} {locale.t('level')}" /></div>
    {#if constraint !== undefined && isNumeric(constraint) && typeof gain === "number"}
      <div class="absolute inset-0"><Slider {constraint} value={gain} {label} text={locale.value("gain", constraint, gain)} neutral={0} overlay disabled={!device.editable} onchange={set} /></div>
    {/if}
  </div>
</article>
