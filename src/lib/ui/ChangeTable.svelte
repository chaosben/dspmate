<script lang="ts">
  import type { BlockChange } from "../catalogue/index.ts";
  import { device } from "./device.svelte.ts";
  import { valueText } from "./value-text.ts";

  let { changes }: { changes: readonly BlockChange[] } = $props();
  const rows = $derived(
    changes.flatMap(({ path, values }) => {
      const block = device.blocks.get(path);
      return Object.entries(values).map(([field, value]) => {
        const text = (which: typeof value | undefined): string => valueText(block?.type ?? "gain", field, block?.fields[field], which);
        return { id: `${path}.${field}`, what: device.describe(path, field), before: text(device.values(path)[field]), after: text(value) };
      });
    }),
  );
</script>

<div class="max-h-72 overflow-auto">
  <table class="table table-xs">
    <tbody>
      {#each rows as { id, what, before, after } (id)}
        <tr><td>{what}</td><td class="text-right whitespace-nowrap text-base-content/70">{before}</td><td class="text-right whitespace-nowrap">→ {after}</td></tr>
      {/each}
    </tbody>
  </table>
</div>
