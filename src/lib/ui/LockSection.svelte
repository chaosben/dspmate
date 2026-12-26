<script lang="ts">
  import type { DeviceProfile } from "../profiles/types.ts";
  import { device } from "./device.svelte.ts";
  import { locale } from "./locale.svelte.ts";

  let { profile }: { profile: DeviceProfile } = $props();

  let first = $state("");
  let second = $state("");
  const { operations, unlock } = $derived(profile);
  const locked = $derived(device.lock?.unit === true);
  const fits = $derived(unlock !== undefined && first.length === unlock.length && (unlock.charset === "digits" ? /^[0-9]+$/ : /^[\x20-\x7e]+$/).test(first));
  const differs = $derived(second.length === first.length && second !== first);

  async function lock(): Promise<void> {
    const password = first;
    if (!(await device.operate({ kind: "lockUnit", password }, locale.t("lockAction")))) return;
    first = second = "";
    // a unit that ends the connection says so on the start page
    if (device.profile !== undefined) device.tell(locale.t("lockSet"));
  }
</script>

{#if operations.lockPanel !== undefined || operations.lockUnit !== undefined}
  <section class="flex flex-col gap-4 rounded-box bg-base-200 p-4">
    <h2 class="font-semibold">{locale.t("lockTitle")}</h2>
    {#if operations.lockPanel !== undefined}
      <div class="flex flex-col gap-1">
        <label class="flex items-center gap-3">
          <input
            type="checkbox"
            class="toggle toggle-sm"
            disabled={!device.editable}
            checked={device.lock?.panel === true}
            onchange={(event) => {
              const { currentTarget } = event;
              void device.operate({ kind: "lockPanel", on: currentTarget.checked }, locale.t("lockPanel")).then(() => (currentTarget.checked = device.lock?.panel === true));
            }}
          />
          {locale.t("lockPanel")}
        </label>
        <p class="max-w-prose text-sm text-base-content/70">{locale.t("lockPanelHint")}</p>
      </div>
    {/if}
    {#if operations.lockUnit !== undefined && unlock !== undefined}
      <form
        class="flex flex-col gap-3"
        onsubmit={(event) => {
          event.preventDefault();
          if (fits && second === first) void lock();
        }}
      >
        <h3 class="text-sm font-semibold">{locale.t(locked ? "lockChange" : "lockWithPassword")}</h3>
        {#if operations.unlockUnit !== undefined}
          <p class="flex items-center gap-2 text-sm"><span class={["status", locked ? "status-warning" : "status-neutral"]}></span>{locale.t(locked ? "lockIsOn" : "lockIsOff")}</p>
        {/if}
        <p class="max-w-prose text-sm text-base-content/70">
          {locale.t(unlock.checkedBy === "unit" ? "lockByUnit" : "lockBySoftware")}
          {locale.t("lockRemember", { n: unlock.factoryPassword })}
        </p>
        <div class="flex flex-wrap items-start gap-3">
          {#each [0, 1] as n (n)}
            <label class="flex flex-col gap-1">
              <span class="text-sm text-base-content/70">{locale.t(n === 0 ? "newPassword" : "repeatPassword")}</span>
              <input
                type="password"
                class={["input w-44", n === 1 && differs && "input-error"]}
                autocomplete="new-password"
                inputmode={unlock.charset === "digits" ? "numeric" : "text"}
                maxlength={unlock.length}
                aria-describedby="lock-rule"
                aria-invalid={n === 1 && differs}
                disabled={!device.editable}
                bind:value={() => (n === 0 ? first : second), (value) => (n === 0 ? (first = value) : (second = value))}
              />
            </label>
          {/each}
        </div>
        <p id="lock-rule" class="text-sm text-base-content/70" aria-live="polite">{differs ? locale.t("passwordsDiffer") : locale.t(unlock.charset === "digits" ? "passwordDigits" : "passwordAscii", { n: unlock.length })}</p>
        <div class="flex flex-wrap gap-2">
          <button class="btn btn-sm" disabled={!device.editable || !fits || second !== first}>{locale.t("lockAction")}</button>
          {#if locked && operations.unlockUnit !== undefined}
            <button type="button" class="btn btn-sm" disabled={!device.editable} onclick={() => device.operate({ kind: "unlockUnit" }, locale.t("lockLift"))}>{locale.t("lockLift")}</button>
          {/if}
        </div>
      </form>
    {/if}
  </section>
{/if}
