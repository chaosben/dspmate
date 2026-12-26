<script lang="ts">
  import { BLOCK_TYPES, sameValue, type BlockChange, type BlockPath, type ParamId } from "../catalogue/index.ts";
  import type { Items } from "../profiles/types.ts";
  import { device } from "./device.svelte.ts";
  import FieldControl from "./FieldControl.svelte";
  import { wanted } from "./held.ts";
  import { locale } from "./locale.svelte.ts";
  import { constraintsOf } from "./strip-view.ts";

  let { path, items, selected = $bindable() }: { path: string; items: Items; selected: BlockPath | undefined } = $props();
  const columns = $derived(Object.entries(constraintsOf(items)).filter(([field]) => field !== "bypassed"));

  const bands = $derived(Array.from({ length: items.count }, (_, n) => `${path}.${n}`));
  const flat = $derived(bands.every((band) => device.values(band)["gain"] === 0));
  /** What a reset still has to change on a band. */
  const resetOf = (n: number): readonly BlockChange[] => {
    const band = `${path}.${n}`;
    const values = items.basic?.values[n];
    return values === undefined || Object.entries(values).every(([field, value]) => sameValue(device.values(band)[field], value)) ? [] : [{ path: band, values }];
  };
  const resets = $derived(bands.flatMap((_, n) => resetOf(n)));
</script>

<div class="overflow-x-auto">
  <table class="table table-sm [&_td]:px-1.5 [&_th]:px-1.5 @max-2xl:[&_td]:px-1 @max-2xl:[&_th]:px-1 short:[&_:is(.input,.select)]:h-7 short:[&_:is(td,th)]:py-0.5">
    <thead>
      <tr>
        <th>{locale.block(items.type)}</th>
        <th>{locale.t("active")}</th>
        {#each columns as [field] (field)}<th>{locale.parameter((BLOCK_TYPES[items.type] as Readonly<Record<string, ParamId>>)[field] ?? "gain")}</th>{/each}
        {#if items.basic !== undefined}<th><span class="sr-only">{locale.t("resetEq")}</span></th>{/if}
      </tr>
    </thead>
    <tbody>
      {#each { length: items.count } as _, n (n)}
        {const band = $derived(`${path}.${n}`)}
        {const on = $derived(device.values(band)["bypassed"] === false)}
        <tr class={[selected === band && "bg-base-300", !on && "opacity-60"]} onfocusin={() => (selected = band)}>
          <th>{n + 1}</th>
          <td>
            <input
              type="checkbox"
              class="toggle toggle-sm"
              aria-label="{locale.t('band', { n: n + 1 })} {locale.t('active')}"
              checked={on}
              disabled={!device.editable}
              onchange={(event) => device.set(band, { bypassed: !wanted(event.currentTarget) })}
            />
          </td>
          {#each columns as [field, constraint] (field)}
            <td><FieldControl path={band} type={items.type} {field} {constraint} bare={locale.t("band", { n: n + 1 })} /></td>
          {/each}
          {#if items.basic !== undefined}
            {const label = $derived(locale.t("resetBand", { n: locale.t("band", { n: n + 1 }) }))}
            <td>
              <button class="btn btn-square btn-ghost btn-xs" aria-label={label} title={label} disabled={!device.editable || resetOf(n).length === 0} onclick={() => device.change(resetOf(n))}
                ><span class="icon-[material-symbols-light--restart-alt] size-5"></span></button
              >
            </td>
          {/if}
        </tr>
      {/each}
    </tbody>
  </table>
</div>
<div class="flex flex-wrap gap-2 short:-mt-2 short:[&_.btn]:h-6">
  <button class="btn btn-sm" disabled={!device.editable || flat} onclick={() => device.change(bands.map((band) => ({ path: band, values: { gain: 0 } })))}>{locale.t("allFlat")}</button>
  {#if items.basic !== undefined}
    <button class="btn btn-sm" title={locale.t("resetEqHint")} disabled={!device.editable || resets.length === 0} onclick={() => device.change(resets)}>{locale.t("resetEq")}</button>
  {/if}
</div>
