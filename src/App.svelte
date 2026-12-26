<script lang="ts">
  import AcceptancePage from "./lib/ui/AcceptancePage.svelte";
  import AppHeader from "./lib/ui/AppHeader.svelte";
  import AudioCheck from "./lib/ui/AudioCheck.svelte";
  import ConnectPage from "./lib/ui/ConnectPage.svelte";
  import { device } from "./lib/ui/device.svelte.ts";
  import DevicePage from "./lib/ui/DevicePage.svelte";
  import { locale, theme } from "./lib/ui/locale.svelte.ts";
  import QuestionDialog from "./lib/ui/QuestionDialog.svelte";
  import { saveReport } from "./lib/ui/report.ts";

  /** Bench pages, not part of the app proper: reached by address only. */
  let hash = $state(location.hash);
  const bench = $derived(hash === "#audio" || hash === "#acceptance");
  const connected = $derived(device.profile !== undefined && !device.demo);

  $effect(() => {
    document.documentElement.lang = locale.language;
    document.documentElement.dataset["theme"] = theme.light ? "light" : "dark";
    document.title = device.profile === undefined ? `DSPMate – ${locale.t("pageTitle")}` : `${device.profile.identity.model} – DSPMate`;
  });
</script>

<svelte:window
  onhashchange={() => (hash = location.hash)}
  onbeforeunload={(event) => {
    // without its goodbye a unit may keep its panel locked
    if (connected) event.preventDefault();
  }}
  onpagehide={() => void device.disconnect()}
/>

{#if device.profile !== undefined && !bench}
  <DevicePage profile={device.profile} />
{:else}
  <AppHeader />
  <main class="mx-auto flex w-full max-w-7xl flex-col gap-4 p-4">
    {#if hash === "#audio"}
      <h1 class="text-lg font-semibold">{locale.t("audioTitle")}</h1>
      <AudioCheck />
      <div class="flex flex-wrap items-center gap-4">
        <button class="btn" onclick={saveReport}>{locale.t("report")}</button>
        <p class="text-base-content/70">{locale.t("reportHint")}</p>
      </div>
    {:else if hash === "#acceptance"}
      <h1 class="text-lg font-semibold">{locale.t("acceptanceTitle")}</h1>
      {#if device.profile === undefined}
        <p>{locale.t("acceptanceConnect")}</p>
        <ConnectPage />
      {:else}
        <AcceptancePage profile={device.profile} />
      {/if}
    {:else}
      <ConnectPage />
    {/if}
  </main>
{/if}

{#if device.question !== undefined}
  {#key device.question}<QuestionDialog question={device.question} />{/key}
{/if}
<div class="toast z-50" aria-live="polite">
  {#each device.notices as notice (notice.id)}
    <div class={["alert", notice.kind === "error" ? "alert-error" : "alert-info"]}>
      <span>{notice.text}</span>
      <button class="btn btn-square btn-ghost btn-sm" aria-label={locale.t("dismiss")} title={locale.t("dismiss")} onclick={() => device.dismiss(notice.id)}
        ><span class="icon-[material-symbols-light--close] size-5"></span></button
      >
    </div>
  {/each}
</div>
