<script lang="ts">
  import { signalPaths } from "../assistants/signal-path.ts";
  import type { BlockPath } from "../catalogue/index.ts";
  import type { DeviceProfile, Slot, Strip } from "../profiles/types.ts";
  import type { StripRef } from "../protocol/driver.ts";
  import BlockEditor from "./BlockEditor.svelte";
  import { device, pathOf } from "./device.svelte.ts";
  import DynamicsCurve from "./DynamicsCurve.svelte";
  import ResponseCurve from "./ResponseCurve.svelte";
  import { bent, blockOf, curveParts, shapesLevel, shapesResponse } from "./strip-view.ts";

  /** One block of the chain: a frequency response above its values, because it needs the whole width; a level curve beside them. */
  let { profile, slot, strip, at }: { profile: DeviceProfile; slot: Slot; strip: Strip; at: StripRef } = $props();
  const prefix = $derived(pathOf(at));
  const paths = $derived(signalPaths(profile, device.view, at));
  let selected = $state<BlockPath>();
</script>

<div class="@container flex min-h-0 min-w-0 flex-1 flex-col">
  {#if shapesResponse(slot)}
    <div class="flex min-h-0 flex-1 flex-col gap-3">
      <ResponseCurve parts={curveParts(strip, device.view, prefix)} {paths} guides bind:selected />
      <BlockEditor {slot} {prefix} bind:selected />
    </div>
  {:else if shapesLevel(slot)}
    {const block = $derived(blockOf(slot))}
    {const path = $derived(`${prefix}.${block.id}`)}
    <div class="flex min-h-0 flex-1 flex-col gap-3 @4xl:flex-row">
      <DynamicsCurve {block} {path} bend={(field, wanted) => bent(block, device.values(path), field, wanted)} />
      <div class="min-w-0 @4xl:flex-1"><BlockEditor {slot} {prefix} /></div>
    </div>
  {:else}
    <BlockEditor {slot} {prefix} />
  {/if}
</div>
