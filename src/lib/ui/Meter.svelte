<script lang="ts">
  import { device } from "./device.svelte.ts";
  import { locale } from "./locale.svelte.ts";

  interface Props {
    /** Position in the profile's channel list: inputs, then outputs. */
    channel: number;
    label: string;
  }
  let { channel, label }: Props = $props();

  const scale = $derived(device.profile?.meters.scale ?? { min: 0, max: 1 });
  const level = $derived(device.meters.levels[channel]);
  const clipping = $derived(device.meters.clipping[channel] === true);
  const share = $derived(typeof level === "number" ? Math.min(1, Math.max(0, (level - scale.min) / (scale.max - scale.min))) : 0);
</script>

<div
  role="meter"
  aria-label={label}
  aria-valuemin={scale.min}
  aria-valuemax={scale.max}
  aria-valuenow={typeof level === "number" ? Math.min(scale.max, Math.max(scale.min, Math.round(level))) : scale.min}
  aria-valuetext={typeof level === "number" ? `${locale.number(level, 0)} dB${clipping ? `, ${locale.t("clipping")}` : ""}` : locale.t("noSignal")}
  class="relative h-full w-full overflow-hidden rounded-field bg-base-300 outline -outline-offset-1 outline-base-content/20"
>
  <!-- the whole scale is painted and cut off at the level, so a colour always means the same level -->
  <span class="absolute inset-0 bg-linear-to-r from-success from-70% via-warning via-88% to-error" style:clip-path="inset(0 {(1 - share) * 100}% 0 0)"></span>
  <!-- comes on at once and fades slowly, so a short clip is still seen -->
  {#if device.profile?.meters.clipping}
    <span
      class={["absolute inset-y-0 right-3 flex items-center rounded-field bg-error px-1.5 text-[0.65rem] leading-none font-bold text-error-content transition-opacity", clipping ? "opacity-100 duration-0" : "opacity-0 duration-[2000ms]"]}
      aria-hidden="true">CLIP</span
    >
  {/if}
</div>
