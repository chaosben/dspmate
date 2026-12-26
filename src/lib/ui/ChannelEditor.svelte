<script lang="ts">
  import type { StripRef } from "../protocol/driver.ts";
  import type { DeviceProfile } from "../profiles/types.ts";
  import BlockPanel from "./BlockPanel.svelte";
  import ChannelTools from "./ChannelTools.svelte";
  import { device, pathOf } from "./device.svelte.ts";
  import FieldControl from "./FieldControl.svelte";
  import { locale } from "./locale.svelte.ts";
  import RoutingEditor from "./RoutingEditor.svelte";
  import { ROUTING, acts, blockOf, chainOf, constraintsOf, findBlock, shownBlocks } from "./strip-view.ts";

  interface Props {
    profile: DeviceProfile;
    at: StripRef;
    /** Block ids by when they were chosen, the latest first. Kept across channels, so the same block opens. */
    recent: readonly string[];
    onopen: (block: string) => void;
  }
  let { profile, at, recent, onopen }: Props = $props();

  const strip = $derived(profile.topology[at.side === "input" ? "inputs" : "outputs"][at.index]);
  const prefix = $derived(pathOf(at));
  const chain = $derived(strip === undefined ? [] : chainOf(strip));
  const coupled = $derived(device.coupledWith(at).filter((index) => index !== at.index));
  const polarity = $derived(strip === undefined ? undefined : findBlock(strip, "polarity"));
  const name = $derived(strip === undefined ? undefined : findBlock(strip, "name"));
  const nameLimit = $derived(name === undefined || device.coverage(`${prefix}.name`, "name") !== "write" ? undefined : constraintsOf(name)["name"]);
  const inverted = $derived(device.values(`${prefix}.polarity`)["polarity"] === "inverted");

  let width = $state(0);
  /** From here on two blocks fit side by side, each about as wide as the only one on a Full HD screen. */
  const TWO_BLOCKS = 2900;
  const ids = $derived([...(at.side === "output" ? [ROUTING] : []), ...chain.map((slot) => blockOf(slot).id)]);
  const shown = $derived(shownBlocks(chain, ids, recent, width >= TWO_BLOCKS ? 2 : 1));
</script>

{#if strip !== undefined}
  <div class="flex min-h-full flex-col gap-3" bind:clientWidth={width}>
    <header class="flex flex-wrap items-center gap-x-3 gap-y-1">
      <h2 class={["text-xl font-semibold", nameLimit !== undefined && "sr-only"]}>{device.stripName(at)}</h2>
      {#if nameLimit !== undefined}
        <div class="w-40"><FieldControl path="{prefix}.name" type="name" field="name" constraint={nameLimit} bare={device.stripName(at)} /></div>
      {/if}
      {#if coupled.length > 0}
        <p class="flex items-center gap-1 text-sm">
          <span class="icon-[material-symbols-light--link] size-5"></span>
          {profile.links.find(({ side }) => side === at.side)?.membership.kind === "modeSelected"
            ? locale.t("stereoLinked")
            : locale.t("linkedWith", { n: coupled.map((index) => device.stripName({ side: at.side, index })).join(", ") })}
        </p>
      {/if}
      <div class="ml-auto flex flex-wrap items-center gap-1">
        {#if polarity !== undefined}
          <button
            class={["btn btn-sm", inverted ? "btn-warning" : "btn-ghost"]}
            aria-pressed={inverted}
            title={locale.option(inverted ? "inverted" : "normal")}
            disabled={!device.editable}
            onclick={() => device.set(`${prefix}.polarity`, { polarity: inverted ? "normal" : "inverted" })}>Ø {locale.block("polarity")}</button
          >
        {/if}
        {#key prefix}<ChannelTools {profile} {at} />{/key}
      </div>
    </header>

    <nav class="flex flex-wrap gap-1" aria-label={device.stripName(at)}>
      {#if at.side === "output"}
        <button class={["btn btn-sm", shown.includes(ROUTING) && "btn-primary"]} aria-current={shown.includes(ROUTING)} onclick={() => onopen(ROUTING)}>{locale.t("routing")}</button>
      {/if}
      {#each chain as slot (blockOf(slot).id)}
        {const block = $derived(blockOf(slot))}
        {const on = $derived(acts(slot, device.view, prefix))}
        <button class={["btn btn-sm", shown.includes(block.id) && "btn-primary"]} aria-current={shown.includes(block.id)} onclick={() => onopen(block.id)}>
          <span class={["status", on ? "status-success" : "opacity-40"]}></span>
          {locale.block(block.id === "highPass" || block.id === "lowPass" ? block.id : block.type)}
          {#if !on}<span class="sr-only">({locale.t("off")})</span>{/if}
        </button>
      {/each}
    </nav>
    {#if strip.order.claim === "undocumented"}<p class="text-sm text-base-content/70">{locale.t("orderUnknown")}</p>{/if}

    <div class="flex min-h-0 flex-1 gap-3">
      {#each shown as id (id)}
        {const slot = $derived(chain.find((entry) => blockOf(entry).id === id))}
        {#if slot !== undefined}
          <BlockPanel {profile} {slot} {strip} {at} />
        {:else}
          <div class="min-w-0 flex-1"><RoutingEditor {profile} output={at.index} /></div>
        {/if}
      {/each}
    </div>
  </div>
{/if}
