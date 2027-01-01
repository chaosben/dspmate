<script lang="ts">
  import { DEVICES, type RegistryEntry } from "../profiles/registry.ts";
  import { SUPPORTERS } from "../supporters.ts";
  import { transportAvailable } from "../transport/connect.ts";
  import { appUpdate } from "./app-update.svelte.ts";
  import { device } from "./device.svelte.ts";
  import { locale, remember, remembered } from "./locale.svelte.ts";

  // loaded before the click: the browser only opens its picker right after one
  const entries = DEVICES.map((entry) => ({ entry, profile: entry.load() }));
  const REPOSITORY = "https://github.com/ChaosBen/dspmate";
  /** For those who offer a unit; problems go to the issues. */
  const CONTACT = "chaosben@gmail.com";
  const CHOSEN = "device";
  const keyOf = (entry: RegistryEntry): string => `${entry.manufacturer} ${entry.model}`;
  const manufacturers = [...new Set(DEVICES.map((entry) => entry.manufacturer))];

  const phase = $derived(device.phase);
  let chosen = $state.raw(entries.find(({ entry }) => keyOf(entry) === remembered(CHOSEN)) ?? entries[0]);
  let password = $state("");
  const models = $derived(entries.filter(({ entry }) => entry.manufacturer === chosen?.entry.manufacturer));
  const waiting = $derived(phase.kind === "opening");
  const asking = $derived(phase.kind === "password");

  // this page stands at the start and again after every disconnect
  appUpdate.check();

  function choose(next: (typeof entries)[number] | undefined): void {
    if (next === undefined) return;
    chosen = next;
    remember(CHOSEN, keyOf(next.entry));
  }
</script>

<div class="mx-auto flex w-full max-w-3xl flex-col gap-6 py-4 sm:py-8">
  <div class="flex flex-col gap-2">
    <h1 class="text-2xl font-semibold text-balance">{locale.t("intro")}</h1>
    <p class="max-w-prose text-base-content/70">{locale.t("introMore")}</p>
  </div>

  <div class="flex flex-col gap-2" aria-live="polite">
    {#if appUpdate.ready}
      <div class="alert alert-vertical alert-info sm:alert-horizontal">
        <span class="icon-[material-symbols-light--refresh] size-6"></span>
        <div>
          <p class="font-semibold">{locale.t("update")}</p>
          {#if appUpdate.elsewhere}<p>{locale.t("updateElsewhere")}</p>{/if}
        </div>
        <button class="btn btn-sm" disabled={waiting || asking} onclick={() => appUpdate.take()}>{locale.t("updateNow")}</button>
      </div>
    {/if}
    {#if device.farewell !== undefined}<div class="alert alert-info">{device.farewell}</div>{/if}
    {#if device.problem.length > 0}
      <div role="alert" class="alert alert-warning">
        <div>{#each device.problem as line (line)}<p>{line}</p>{/each}</div>
      </div>
    {/if}
  </div>

  {#if chosen !== undefined}
    <section class="flex flex-col gap-4 rounded-box bg-base-200 p-5">
      <div class="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <label class="flex flex-col gap-1">
          <span class="text-sm text-base-content/70">{locale.t("manufacturer")}</span>
          <select class="select w-full" disabled={waiting || asking} value={chosen.entry.manufacturer} onchange={(event) => choose(entries.find(({ entry }) => entry.manufacturer === event.currentTarget.value))}>
            {#each manufacturers as manufacturer (manufacturer)}<option>{manufacturer}</option>{/each}
          </select>
        </label>
        <label class="flex flex-col gap-1">
          <span class="text-sm text-base-content/70">{locale.t("model")}</span>
          <select class="select w-full" disabled={waiting || asking} value={chosen.entry.model} onchange={(event) => choose(models.find(({ entry }) => entry.model === event.currentTarget.value))}>
            {#each models as { entry } (entry.model)}<option>{entry.model}</option>{/each}
          </select>
        </label>
      </div>
      {#await chosen.profile then loaded}
        {const entry = $derived(chosen.entry)}
        {const transport = $derived(loaded.transports[0])}
        {#if transport === undefined || !transportAvailable(transport)}
          <p>{locale.t("noApi")}</p>
        {:else if asking}
          <form
            class="flex flex-col gap-3"
            onsubmit={(event) => {
              event.preventDefault();
              const typed = password;
              password = "";
              void (phase.kind === "password" && phase.demo ? device.startDemo(entry, typed) : device.connect(entry, typed));
            }}
          >
            <p>{locale.t(phase.kind === "password" && phase.rejected ? "rejected" : "locked")}</p>
            <label class="flex flex-col gap-1">
              <span class="text-sm text-base-content/70">{locale.t("password")}</span>
              <input type="password" class="input" aria-describedby="password-hint" autocomplete="off" inputmode={loaded.unlock?.charset === "digits" ? "numeric" : "text"} maxlength={loaded.unlock?.length} bind:value={password} />
              <span id="password-hint" class="text-sm text-base-content/70">{locale.t("passwordHint", { n: loaded.unlock?.factoryPassword ?? "" })}{loaded.unlock?.checkedBy === "unit" ? ` ${locale.t("lockReturns")}` : ""}</span>
            </label>
            <div class="flex gap-2">
              <button class="btn btn-primary" disabled={password.length !== loaded.unlock?.length}>{locale.t("unlock")}</button>
              <button type="button" class="btn btn-ghost" onclick={() => device.cancelPassword()}>{locale.t("cancel")}</button>
            </div>
          </form>
        {:else}
          <p class="text-base-content/70">
            {locale.t("closeOthers")}
            {transport.kind === "hid" ? locale.t("pick", { n: transport.pickerName }) : locale.t("pickPort")}
          </p>
          <div class="flex flex-wrap items-center gap-3">
            <button class="btn btn-primary" disabled={waiting} onclick={() => device.connect(entry)}>
              {#if waiting}<span class="loading loading-sm loading-spinner"></span>{:else}<span class="icon-[material-symbols-light--cable] size-6"></span>{/if}
              {phase.kind === "opening" && phase.answers > 0 ? locale.t("readingUnit", { n: phase.answers }) : locale.t(waiting ? "connecting" : "connect")}
            </button>
          </div>
        {/if}
        {#if !asking}<button class="btn btn-ghost btn-sm self-start" disabled={waiting} onclick={() => device.startDemo(entry)}>{locale.t("tryDemo")}</button>{/if}
      {/await}
    </section>
  {/if}

  <section class="flex flex-col gap-2">
    <h2 class="font-semibold">{locale.t("safety")}</h2>
    <ul class="ml-5 flex max-w-prose list-disc flex-col gap-1">
      <li>{locale.t("safetyVolume")}</li>
      <li>{locale.t("safetySave")}</li>
      <li>{locale.t("safetyLeave")}</li>
    </ul>
  </section>

  <section class="flex flex-col gap-2">
    <h2 class="font-semibold">{locale.t("supportedDevices")}</h2>
    <table class="table table-sm">
      <thead><tr><th>{locale.t("manufacturer")}</th><th>{locale.t("model")}</th><th>{locale.t("testedWith")}</th></tr></thead>
      <tbody>
        {#each entries as { entry, profile } (keyOf(entry))}
          <tr><td>{entry.manufacturer}</td><td>{entry.model}</td><td>{#await profile then { identity }}{identity.testedVersions.join(", ")}{/await}</td></tr>
        {/each}
      </tbody>
    </table>
    <p class="max-w-prose text-sm text-base-content/70">{locale.t("independent")}</p>
  </section>

  <section class="flex flex-col gap-2 rounded-box border border-warning/40 p-5">
    <h2 class="flex items-center gap-2 font-semibold"><span class="icon-[material-symbols-light--trophy-outline] size-6 text-warning"></span>{locale.t("hallOfFame")}</h2>
    <p class="max-w-prose text-sm text-base-content/70">{locale.t("hallOfFameHint")}</p>
    {#if SUPPORTERS.length === 0}
      <p class="text-sm">{locale.t("hallOfFameEmpty")}</p>
    {:else}
      <ul class="flex flex-col gap-3">
        {#each SUPPORTERS as { manufacturer, contribution, url } (manufacturer)}
          <li>
            {#if url !== undefined}<a class="link text-lg font-semibold" href={url} target="_blank" rel="noreferrer">{manufacturer}</a>{:else}<span class="text-lg font-semibold">{manufacturer}</span>{/if}
            <p class="text-sm">{contribution[locale.language === "de" ? 0 : 1]}</p>
          </li>
        {/each}
      </ul>
    {/if}
    <p class="text-sm">{locale.t("offerUnit")} <a class="link" href="mailto:{CONTACT}">{CONTACT}</a></p>
  </section>

  <footer class="flex flex-col gap-2 border-t border-base-content/10 pt-4 text-sm text-base-content/70">
    <p class="max-w-prose">{locale.t("warranty")}</p>
    <nav class="flex flex-wrap gap-x-4 gap-y-1">
      <a class="link" href={REPOSITORY} target="_blank" rel="noreferrer">{locale.t("sourceCode")}</a>
      <a class="link" href="{REPOSITORY}/issues" target="_blank" rel="noreferrer">{locale.t("reportProblem")}</a>
      <a class="link" href="{REPOSITORY}/blob/main/LICENSE" target="_blank" rel="noreferrer">{locale.t("licence")}</a>
      <a class="link" href="{import.meta.env.BASE_URL}third-party.txt" target="_blank" rel="noreferrer">{locale.t("thirdParty")}</a>
    </nav>
  </footer>
</div>
