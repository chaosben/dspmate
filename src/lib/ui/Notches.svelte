<script lang="ts">
  import { isNumeric } from "../catalogue/index.ts";
  import type { Items } from "../profiles/types.ts";
  import { device } from "./device.svelte.ts";
  import { locale } from "./locale.svelte.ts";
  import { constraintsOf } from "./strip-view.ts";

  let { path, items, input }: { path: string; items: Items; input: number } = $props();
  const constraint = $derived(constraintsOf(items)["frequency"]);
  const notches = $derived(Array.from({ length: items.count }, (_, n) => device.values(`${path}.${n}`)));
  const clear = (scope: "live" | "all") => device.operate({ kind: "clearNotches", input, scope }, locale.t(scope === "live" ? "clearLive" : "clearAll"));
</script>

<div class="flex flex-col gap-2">
  <p class="text-sm text-base-content/70">{locale.t("deviceSetsNotches")}</p>
  <ul class="flex flex-wrap gap-2">
    {#each notches as { frequency, inserted }, n (n)}
      <li class={["badge", inserted === true ? "badge-primary" : "badge-ghost"]}>
        {n + 1}: {inserted === true && typeof frequency === "number" && constraint !== undefined && isNumeric(constraint)
          ? locale.value("feedback.notch.frequency", constraint, frequency)
          : locale.t("notchFree")}
      </li>
    {/each}
  </ul>
  {#if device.profile?.operations.clearNotches !== undefined}
    <div class="flex flex-wrap gap-2">
      <button class="btn btn-sm" disabled={!device.editable} onclick={() => clear("live")}>{locale.t("clearLive")}</button>
      <button class="btn btn-sm" disabled={!device.editable} onclick={() => clear("all")}>{locale.t("clearAll")}</button>
    </div>
  {/if}
</div>
