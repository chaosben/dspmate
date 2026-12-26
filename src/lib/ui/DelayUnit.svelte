<script lang="ts">
  import { delayUnit, locale } from "./locale.svelte.ts";

  const id = $props.id();
  const options = $derived([[false, "ms"], [true, delayUnit.length]] as const);
</script>

<div class="join shrink-0" role="radiogroup" aria-label={locale.t("delayIn")} title={locale.t("delayIn")}>
  {#each options as [asLength, unit] (asLength)}
    <input type="radio" name="{id}-unit" class="btn join-item btn-sm" aria-label={unit} checked={delayUnit.asLength === asLength} onchange={() => delayUnit.show(asLength)} />
  {/each}
</div>
