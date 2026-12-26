<script lang="ts">
  import type { Snippet } from "svelte";
  import { delayUnit, locale, theme } from "./locale.svelte.ts";

  /** The one header row. `children`: what the open device adds to it. */
  let { children }: { children?: Snippet } = $props();
</script>

<header class="flex min-h-12 shrink-0 flex-wrap items-center gap-x-2 gap-y-1 xl:gap-x-3 bg-base-200 px-3 py-1">
  <div class="flex items-center gap-2">
    <img src="{import.meta.env.BASE_URL}logo.svg" alt="" class="size-7" />
    <span class={["text-lg font-semibold", children !== undefined && "max-xl:sr-only"]}>DSPMate</span>
  </div>
  {@render children?.()}
  <button class={["btn btn-square btn-ghost btn-sm", children === undefined && "ml-auto"]} popovertarget="app-menu" style="anchor-name:--app-menu" aria-label={locale.t("menu")} title={locale.t("menu")}>
    <span class="icon-[material-symbols-light--settings-outline] size-6"></span>
  </button>
  <div popover id="app-menu" style="position-anchor:--app-menu" class="dropdown dropdown-end w-72 rounded-box border border-base-content/10 bg-base-200 p-4 shadow-lg">
    <div class="flex flex-col gap-4">
      <label class="flex items-center justify-between gap-3 text-sm">
        {locale.t("language")}
        <select class="select select-sm w-auto" value={locale.language} onchange={(event) => locale.choose(event.currentTarget.value === "de" ? "de" : "en")}>
          <option value="de">Deutsch</option>
          <option value="en">English</option>
        </select>
      </label>
      <label class="flex items-center justify-between gap-3 text-sm">
        {locale.t("lengthUnit")}
        <select class="select select-sm w-auto" value={delayUnit.chosen} onchange={(event) => delayUnit.choose(event.currentTarget.value)}>
          <option value="auto">{locale.t("lengthAuto", { n: delayUnit.automatic })}</option>
          <option value="m">{locale.option("m")}</option>
          <option value="ft">{locale.option("ft")}</option>
        </select>
      </label>
      <label class="flex items-center justify-between gap-3 text-sm">
        {locale.t("lightTheme")}
        <input type="checkbox" class="toggle toggle-sm" checked={theme.light} onchange={(event) => theme.choose(event.currentTarget.checked)} />
      </label>
    </div>
  </div>
</header>
