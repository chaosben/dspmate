<script lang="ts">
  import { suits } from "../assistants/ring-out.ts";
  import type { DeviceProfile } from "../profiles/types.ts";
  import { device } from "./device.svelte.ts";
  import { locale } from "./locale.svelte.ts";
  import RingOut from "./RingOut.svelte";

  /** `open` is kept by the caller, so another page and back changes nothing. */
  let { profile, open = $bindable() }: { profile: DeviceProfile; open: string | undefined } = $props();

  const ASSISTANTS = [{ id: "ringOut", icon: "icon-[material-symbols-light--mic-outline]", suits, view: RingOut }] as const;
  const chosen = $derived(ASSISTANTS.find(({ id }) => id === open));
</script>

{#if chosen === undefined}
  <h2 class="text-xl font-semibold">{locale.t("assistants")}</h2>
  <div class="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
    {#each ASSISTANTS as { id, icon, suits: fits } (id)}
      <section class="card card-border bg-base-200" aria-label={locale.t(`${id}.name`)}>
        <div class="card-body">
          <h3 class="card-title"><span class="{icon} size-7"></span>{locale.t(`${id}.name`)}</h3>
          <p>{locale.t(`${id}.purpose`)}</p>
          <p class="text-sm text-base-content/70">{locale.t(fits(profile) ? `${id}.needs` : `${id}.unsuited`)}</p>
          <div class="card-actions">
            <button class="btn btn-primary btn-sm" disabled={!fits(profile)} onclick={() => (open = id)}>{locale.t("openAssistant")}</button>
          </div>
        </div>
      </section>
    {/each}
  </div>
{:else}
  <div class="flex items-center gap-2">
    <button class="btn btn-square btn-ghost btn-sm" aria-label={locale.t("back")} title={locale.t("back")} disabled={device.reserved} onclick={() => (open = undefined)}><span class="icon-[material-symbols-light--arrow-back] size-6"></span></button>
    <h2 class="text-xl font-semibold">{locale.t(`${chosen.id}.name`)}</h2>
  </div>
  <chosen.view {profile} />
{/if}
