<script lang="ts">
  import { MediaQuery } from "svelte/reactivity";
  import type { StripRef } from "../protocol/driver.ts";
  import type { DeviceProfile } from "../profiles/types.ts";
  import ChannelEditor from "./ChannelEditor.svelte";
  import ChannelList from "./ChannelList.svelte";
  import { ROUTING } from "./strip-view.ts";

  interface Props {
    profile: DeviceProfile;
    /** Kept by the caller, so another page and back changes nothing. */
    at: StripRef;
    recent: readonly string[];
  }
  let { profile, at = $bindable(), recent = $bindable() }: Props = $props();
  const beside = new MediaQuery("min-width: 48rem", true);
  let height = $state<number>();
  const open = (block: string): void => void (recent = [block, ...recent.filter((id) => id !== block)]);
</script>

<div class="flex min-h-0 flex-1 flex-col md:flex-row">
  <aside class="shrink-0 border-base-content/10 px-2 py-1 max-md:border-b md:w-80 md:overflow-y-auto md:border-r xl:w-88 2xl:w-96 min-[150rem]:w-[32rem]" bind:clientHeight={height}>
    <ChannelList
      {profile}
      {at}
      height={beside.current ? height : undefined}
      onchoose={(strip) => (at = strip)}
      onrouting={(index) => {
        at = { side: "output", index };
        open(ROUTING);
      }}
    />
  </aside>
  <div class="min-w-0 flex-1 p-3 md:overflow-y-auto"><ChannelEditor {profile} {at} {recent} onopen={open} /></div>
</div>
