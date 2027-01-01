<script lang="ts">
  import { GUIDES } from "./frequency-guides.ts";
  import { frequencyGuide, locale } from "./locale.svelte.ts";

  /** Picks the guide right where its bar appears: a labelled button while there is none, only its symbol beside the bar. */
  let { onchoose }: { onchoose: () => void } = $props();

  const id = $props.id();
  const shown = $derived(frequencyGuide.shown);
  const label = $derived(`${locale.t("guide")}: ${locale.t(shown?.name ?? "guideOff")}`);
  let menu = $state<HTMLElement>();
  const entries = $derived([{ id: "", name: "guideOff" as const }, ...GUIDES]);

  function choose(wanted: string): void {
    frequencyGuide.choose(wanted);
    onchoose();
    menu?.hidePopover();
  }
</script>

<button class={["btn absolute top-0.5 left-1 gap-1 btn-ghost btn-xs", shown !== undefined && "btn-square text-primary"]} popovertarget="guide-{id}" style="anchor-name:--guide-{id}" aria-label={label} title={label}>
  <span class="icon-[material-symbols-light--help-outline] size-5"></span>{#if shown === undefined}{locale.t("guide")}{/if}
</button>
<ul popover id="guide-{id}" bind:this={menu} style="position-anchor:--guide-{id}" class="dropdown menu w-40 rounded-box border border-base-content/10 bg-base-200 shadow-lg" aria-label={locale.t("guide")}>
  {#each entries as entry (entry.id)}
    {const on = $derived(entry.id === (shown?.id ?? ""))}
    <li><button class={[on && "menu-active"]} aria-pressed={on} onclick={() => choose(entry.id)}>{locale.t(entry.name)}</button></li>
  {/each}
</ul>
