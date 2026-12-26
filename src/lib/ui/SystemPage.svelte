<script lang="ts">
  import type { DeviceProfile } from "../profiles/types.ts";
  import BlockEditor from "./BlockEditor.svelte";
  import { device } from "./device.svelte.ts";
  import { capabilityLabel } from "./labels.ts";
  import LockSection from "./LockSection.svelte";
  import { locale } from "./locale.svelte.ts";
  import { blockOf } from "./strip-view.ts";

  let { profile }: { profile: DeviceProfile } = $props();
  const missing = $derived(Object.entries(profile.capabilities).filter(([, { present, app }]) => present && app !== "supported"));
</script>

{#each profile.topology.system as slot (blockOf(slot).id)}
  <BlockEditor {slot} prefix="system" />
{/each}

<LockSection {profile} />

<section class="flex flex-col gap-2 rounded-box bg-base-200 p-4">
  <h2 class="font-semibold">{locale.t("devicePage")}</h2>
  <dl class="grid grid-cols-[auto_1fr] gap-x-6 gap-y-1 text-sm">
    <dt class="text-base-content/70">{locale.t("identity")}</dt>
    <dd>{device.identity ?? locale.t("notReported")}</dd>
    <dt class="text-base-content/70">{locale.t("testedWith")}</dt>
    <dd>{profile.identity.testedVersions.join(", ")}</dd>
  </dl>
  {#if device.untested}<p class="text-sm">{locale.t("untestedFirmware", { n: profile.identity.testedVersions.join(", ") })}</p>{/if}
</section>

<section class="flex flex-col gap-2 rounded-box bg-base-200 p-4">
  <h2 class="font-semibold">{locale.t("notOffered")}</h2>
  <ul class="text-sm">
    {#each missing as [id, { app }] (id)}
      <li>{capabilityLabel(id, locale.language)} <span class="text-base-content/70">– {locale.t(`reason.${app}`)}</span></li>
    {/each}
  </ul>
</section>
