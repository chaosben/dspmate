<script lang="ts">
  import type { StripRef } from "../protocol/driver.ts";
  import type { DeviceProfile } from "../profiles/types.ts";
  import { device } from "./device.svelte.ts";
  import { locale } from "./locale.svelte.ts";

  /** Coupling and copying the selected channel; each device offers what its profile names. */
  let { profile, at }: { profile: DeviceProfile; at: StripRef } = $props();

  const name = $derived(device.stripName(at));
  const strips = $derived(profile.topology[at.side === "input" ? "inputs" : "outputs"]);
  const others = $derived(strips.map((_, index) => index).filter((index) => index !== at.index));
  const group = $derived(device.coupledWith(at));
  const selectable = $derived(profile.links.some((link) => link.side === at.side && link.membership.kind === "userSelected"));
  let picked = $state<number[]>([]);
  const members = $derived([at.index, ...picked].sort((a, b) => a - b));
  const nameOf = (index: number): string => device.stripName({ side: at.side, index });

  let couplePanel = $state<HTMLElement>();
  let copyPanel = $state<HTMLElement>();
  function couple(): void {
    const indices = members;
    couplePanel?.hidePopover();
    void device.operate({ kind: "link", side: at.side, indices }, locale.t("couple"));
  }
  function copy(index: number): void {
    copyPanel?.hidePopover();
    void device.operate({ kind: "copy", source: at, destination: { side: at.side, index } }, locale.t("copy"), locale.t("copyChannel"));
  }
  const PANEL = "dropdown dropdown-end w-72 rounded-box border border-base-content/10 bg-base-200 p-4 shadow-lg";
</script>

{#if selectable && group.length > 1}
  <button class="btn btn-ghost btn-sm" disabled={!device.editable} onclick={() => device.operate({ kind: "unlink", side: at.side, indices: group }, locale.t("uncouple"))}>
    <span class="icon-[material-symbols-light--link-off] size-5"></span>{locale.t("uncouple")}
  </button>
{:else if selectable}
  <button class="btn btn-ghost btn-sm" popovertarget="couple-panel" style="anchor-name:--couple-panel" disabled={!device.editable}>
    <span class="icon-[material-symbols-light--link] size-5"></span>{locale.t("couple")}
  </button>
  <div popover id="couple-panel" bind:this={couplePanel} style="position-anchor:--couple-panel" class={PANEL} onbeforetoggle={(event) => event.newState === "open" && (picked = [])}>
    <div class="flex flex-col gap-3">
      <h3 class="font-semibold">{locale.t("coupleWith", { n: name })}</h3>
      <div class="flex flex-wrap gap-x-4 gap-y-2">
        {#each others as index (index)}
          <label class="flex items-center gap-2">
            <input
              type="checkbox"
              class="checkbox checkbox-sm"
              disabled={device.coupledWith({ side: at.side, index }).length > 1}
              checked={picked.includes(index)}
              onchange={() => (picked = picked.includes(index) ? picked.filter((entry) => entry !== index) : [...picked, index])}
            />
            {nameOf(index)}
          </label>
        {/each}
      </div>
      {#if picked.length > 0}<p class="text-sm">{locale.t("coupleLeader", { n: nameOf(members[0] ?? at.index) })}</p>{/if}
      <button class="btn btn-primary btn-sm self-start" disabled={picked.length === 0} onclick={couple}>{locale.t("couple")}</button>
    </div>
  </div>
{/if}

{#if profile.operations.copy !== undefined}
  <button class="btn btn-ghost btn-sm" popovertarget="copy-panel" style="anchor-name:--copy-panel" disabled={!device.editable}>
    <span class="icon-[material-symbols-light--content-copy-outline] size-5"></span>{locale.t("copy")}
  </button>
  <div popover id="copy-panel" bind:this={copyPanel} style="position-anchor:--copy-panel" class={PANEL}>
    <div class="flex flex-col gap-3">
      <h3 class="font-semibold">{locale.t("copyOnto", { n: name })}</h3>
      <div class="flex flex-wrap gap-2">
        {#each others as index (index)}<button class="btn btn-sm" onclick={() => copy(index)}>{nameOf(index)}</button>{/each}
      </div>
    </div>
  </div>
{/if}
