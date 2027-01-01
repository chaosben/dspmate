<script lang="ts">
  import { ceilingOf, consequencesOf, equalizerOf, freeBands, raisable, RING_OUT, wantedOf, type Filter, type Goal } from "../assistants/ring-out.ts";
  import { toneChange, type Sound } from "../analysis/tone-change.ts";
  import { signalPaths } from "../assistants/signal-path.ts";
  import type { DeviceProfile } from "../profiles/types.ts";
  import { device } from "./device.svelte.ts";
  import { locale } from "./locale.svelte.ts";
  import ResponseCurve from "./ResponseCurve.svelte";
  import { ringOut } from "./ring-out.svelte.ts";
  import { soundCard } from "./sound-card.svelte.ts";
  import { curveParts } from "./strip-view.ts";

  let { profile }: { profile: DeviceProfile } = $props();

  // --- preparing ----------------------------------------------------------------------------------

  /** What the user has switched off; everything else that can take part does. */
  let withoutInputs = $state.raw<readonly number[]>([]);
  let withoutOutputs = $state.raw<readonly number[]>([]);
  let reserve = $state<number>(RING_OUT.reserveDb.default);
  let kind = $state<Goal["kind"]>("reserve");
  let sound = $state<Sound>("speech");
  const goal = $derived<Goal>(kind === "reserve" ? { kind, db: reserve } : { kind, sound });
  let limit = $state<number>();

  const nameOf = (side: "input" | "output", index: number): string => device.stripName({ side, index });
  const all = (strips: readonly unknown[]): number[] => strips.map((_, n) => n);
  const toggled = (list: readonly number[], n: number): readonly number[] => (list.includes(n) ? list.filter((entry) => entry !== n) : [...list, n]);
  const wired = (input: number): boolean => soundCard.channelOf(input) !== undefined;
  const inputs = $derived(all(profile.topology.inputs).filter((n) => wired(n) && !withoutInputs.includes(n)));
  /** An output that hears none of the chosen inputs cannot ring with them. */
  const hears = (output: number): boolean => signalPaths(profile, device.view, { side: "output", index: output }).some(({ input }) => inputs.includes(input));
  const canRise = (output: number): boolean => raisable(profile, device.view, output) && hears(output);
  const outputs = $derived(all(profile.topology.outputs).filter((n) => canRise(n) && !withoutOutputs.includes(n)));
  const ceiling = $derived(ceilingOf(profile, device.view, outputs));
  const free = (input: number): number => {
    const equalizer = equalizerOf(profile, input);
    return equalizer === undefined ? 0 : freeBands(device.view, equalizer).length;
  };
  const most = $derived(Math.max(0, ...inputs.map(free)));
  const maxFilters = $derived(Math.min(limit ?? most, most));
  const SILENT_DB = -100;
  const inRoom = $derived(soundCard.way === "microphone");
  /** What the chosen inputs are heard on: a channel each, or the one microphone. */
  const heardOn = $derived(inRoom ? (inputs.length === 0 || soundCard.source === undefined ? [] : [{ name: locale.t("way.microphone"), channel: soundCard.microphone }]) : inputs.map((n) => ({ name: nameOf("input", n), channel: soundCard.channelOf(n) ?? -1 })));
  const silent = $derived(heardOn.filter(({ channel }) => !((soundCard.levels[channel] ?? 0) > SILENT_DB)));
  const namesOf = (list: readonly { readonly name: string }[]): string => list.map(({ name }) => name).join(", ");
  const clipped = $derived(heardOn.filter(({ channel }) => soundCard.gains[channel] === "clipped"));
  // the simulated room always has a programme playing
  const restless = $derived(device.demo ? [] : heardOn.filter(({ channel }) => soundCard.quiet[channel] === false));
  const missing = $derived(
    soundCard.source === undefined ? "ringOut.noCard" : inputs.length === 0 ? "ringOut.noInput" : outputs.length === 0 ? "ringOut.noOutput" : inputs.some((n) => free(n) === 0) ? "ringOut.noBand" : undefined,
  );

  async function start(): Promise<void> {
    const setup = { inputs, outputs, goal, maxFilters };
    const lines = consequencesOf(profile, device.view, inputs).map(({ kind, input }) => locale.t(`ringOut.${kind}`, { n: nameOf("input", input) }));
    if (await device.ask(locale.t("ringOut.confirm"), [locale.t("ringOut.loud", { n: plain(Math.min(wantedOf(goal), ceiling)) }), ...lines], locale.t("ringOut.start"))) ringOut.start(setup);
  }

  // --- running and result -------------------------------------------------------------------------

  const run = $derived(ringOut.state);
  const heard = $derived(ringOut.setup?.inputs ?? inputs);
  const plain = (value: number): string => locale.number(value, Number.isInteger(value) ? 0 : 1);
  const db = (value: number): string => `${value > 0 ? "+" : ""}${plain(value)} dB`;
  const hz = (value: number): string => (value >= 1000 ? `${locale.number(value / 1000, 2)} kHz` : `${locale.number(value, 0)} Hz`);
  const good = $derived(run?.outcome === "reached" || (run?.outcome === "tone-limit" && (run.quietAt ?? 0) > 0));
  /** Of the input that changes most. */
  const change = $derived(heard.map((n) => toneChange((run?.filters ?? []).filter(({ input }) => input === n))).toSorted((a, b) => a.strongestDb - b.strongestDb)[0]);
  const alarming = $derived(run?.outcome === "link-lost" || run?.outcome === "stubborn");
</script>

<svelte:window
  onkeydown={(event) => {
    if (event.key === "Escape" && ringOut.running) ringOut.stop();
  }}
/>

{#snippet filters(list: readonly Filter[], placed = false)}
  {#if list.length === 0}
    <p class="text-base-content/70">{locale.t("ringOut.noFilters")}</p>
  {:else}
    <table class="table table-sm tabular-nums">
      <thead><tr><th>{locale.t("ringOut.input")}</th>{#if placed}<th>{locale.t("ringOut.place")}</th>{/if}<th>{locale.t("ringOut.frequency")}</th><th>{locale.t("ringOut.cut")}</th><th>Q</th></tr></thead>
      <tbody>
        {#each list.toSorted((a, b) => a.input - b.input || a.frequency - b.frequency) as { path, input, frequency, gain, q } (path)}
          <tr><th>{nameOf("input", input)}</th>{#if placed}<td>{Number(path.split(".").at(-1)) + 1}</td>{/if}<td>{hz(frequency)}</td><td>{db(gain)}</td><td>{locale.number(q, 0)}</td></tr>
        {/each}
      </tbody>
    </table>
  {/if}
{/snippet}

{#snippet curves()}
  <div class={["grid gap-3", heard.length > 1 && "lg:grid-cols-2"]}>
    {#each heard as input (input)}
      {const strip = $derived(profile.topology.inputs[input])}
      {#if strip !== undefined}
        <section class="flex h-72 flex-col gap-1" aria-label={nameOf("input", input)}>
          <h3 class="font-semibold">{nameOf("input", input)}</h3>
          <ResponseCurve parts={curveParts(strip, device.view, `in.${input}`)} selected={undefined} paths={[{ input, db: 0 }]} />
        </section>
      {/if}
    {/each}
  </div>
{/snippet}

{#if run === undefined}
  <p class="max-w-prose">{locale.t("ringOut.how")}</p>
  <div class="grid gap-4 lg:grid-cols-2">
    <section class="card card-border bg-base-200">
      <div class="card-body gap-4">
        <h3 class="card-title">{locale.t("ringOut.prepare")}</h3>
        <fieldset class="flex flex-col gap-2">
          <legend class="mb-1 font-semibold">{locale.t("inputs")}</legend>
          <div class="flex flex-wrap gap-x-5 gap-y-2">
            {#each profile.topology.inputs as strip, n (strip.name)}
              <label class={["flex items-center gap-2", !wired(n) && "opacity-50"]} title={wired(n) ? undefined : locale.t("ringOut.notHeard")}>
                <input type="checkbox" class="checkbox checkbox-sm" disabled={!wired(n)} checked={inputs.includes(n)} onchange={() => (withoutInputs = toggled(withoutInputs, n))} />{nameOf("input", n)}
              </label>
            {/each}
          </div>
          {#if inRoom && inputs.length > 1}<p class="text-sm text-base-content/70">{locale.t("ringOut.allInputs")}</p>{/if}
        </fieldset>
        <fieldset class="flex flex-col gap-2">
          <legend class="mb-1 font-semibold">{locale.t("ringOut.raised")}</legend>
          <div class="flex flex-wrap gap-x-5 gap-y-2">
            {#each profile.topology.outputs as strip, n (strip.name)}
              <label class={["flex items-center gap-2", !canRise(n) && "opacity-50"]} title={canRise(n) ? undefined : locale.t("ringOut.cannotRise")}>
                <input type="checkbox" class="checkbox checkbox-sm" disabled={!canRise(n)} checked={outputs.includes(n)} onchange={() => (withoutOutputs = toggled(withoutOutputs, n))} />{nameOf("output", n)}
              </label>
            {/each}
          </div>
        </fieldset>
        <div class="flex flex-col gap-2">
          <span class="font-semibold">{locale.t("ringOut.goal")}</span>
          <div class="join w-full" role="group" aria-label={locale.t("ringOut.goal")}>
            {#each ["reserve", "most"] as const as entry (entry)}
              <button class={["btn join-item btn-sm flex-1", kind === entry && "btn-primary"]} aria-pressed={kind === entry} onclick={() => (kind = entry)}>{locale.t(`ringOut.goal.${entry}`)}</button>
            {/each}
          </div>
        </div>
        {#if kind === "most"}
        <div class="flex flex-col gap-2">
          <span class="font-semibold">{locale.t("ringOut.sound")}</span>
          <div class="join w-full" role="group" aria-label={locale.t("ringOut.sound")}>
            {#each ["speech", "music"] as const as entry (entry)}
              <button class={["btn join-item btn-sm flex-1", sound === entry && "btn-primary"]} aria-pressed={sound === entry} onclick={() => (sound = entry)}>{locale.t(`ringOut.sound.${entry}`)}</button>
            {/each}
          </div>
          <span class="text-sm text-base-content/70">{locale.t(`ringOut.sound.${sound}Hint`, { n: RING_OUT.reserveDb.max })}</span>
        </div>
        {:else}
        <label class="flex flex-col gap-1">
          <span class="flex justify-between"><span class="font-semibold">{locale.t("ringOut.reserve")}</span><span class="tabular-nums">{reserve} dB</span></span>
          <input type="range" class="range range-primary range-sm w-full" min="1" max={RING_OUT.reserveDb.max} step="1" bind:value={reserve} aria-label={locale.t("ringOut.reserve")} aria-valuetext="{reserve} dB" />
          <span class="text-sm text-base-content/70">{locale.t("ringOut.reserveHint")}</span>
        </label>
        {/if}
        {#if outputs.length > 0 && ceiling < wantedOf(goal)}<p class="text-sm text-warning">{locale.t("ringOut.ceiling", { n: locale.number(ceiling, 1) })}</p>{/if}
        {#if most > 0}
          <label class="flex items-center justify-between gap-3">
            <span class="font-semibold">{locale.t("ringOut.maxFilters")}</span>
            <select class="select select-sm w-auto" value={String(maxFilters)} onchange={(event) => (limit = Number(event.currentTarget.value))}>
              {#each Array.from({ length: most }, (_, n) => n + 1) as count (count)}<option value={String(count)}>{count}</option>{/each}
            </select>
          </label>
        {/if}
      </div>
    </section>
    <section class="card card-border bg-base-200">
      <div class="card-body">
        <h3 class="card-title">{locale.t("ringOut.before")}</h3>
        <ul class="list-disc space-y-1.5 pl-5">
          <li>{locale.t("ringOut.stepMixer")}</li>
          <li>{locale.t("ringOut.stepQuiet")}</li>
          <li>{locale.t("ringOut.stepPeople")}</li>
          {#if inRoom}<li>{locale.t("microphonePlace")}</li>{/if}
          <li>{locale.t("ringOut.stepGain")}</li>
          <li>{locale.t("ringOut.stepFront")}</li>
          <li>{locale.t("ringOut.stepFader")}</li>
        </ul>
        {#if missing !== undefined}
          <div role="alert" class="alert alert-warning">{locale.t(missing)}</div>
        {:else}
          {#if silent.length > 0}<p class="text-sm text-warning">{locale.t("ringOut.silent", { n: namesOf(silent) })}</p>{/if}
          {#if clipped.length > 0}<p class="text-sm text-warning">{namesOf(clipped)}: {locale.t("gain.clipped")}</p>{/if}
          {#if restless.length > 0}<p class="text-sm text-warning">{locale.t("ringOut.notQuiet", { n: namesOf(restless) })}</p>{/if}
        {/if}
        <div class="card-actions mt-auto items-center">
          {#if soundCard.source === undefined}
            <button class="btn" popovertarget="sound-card"><span class="icon-[material-symbols-light--graphic-eq] size-6"></span>{locale.t("soundCard")}</button>
          {/if}
          <button class="btn btn-primary" disabled={missing !== undefined || !device.editable} onclick={start}>{locale.t("ringOut.start")}</button>
        </div>
      </div>
    </section>
  </div>
{:else if ringOut.running}
  <section class="card card-border bg-base-200">
    <div class="card-body flex-row flex-wrap items-center gap-x-8 gap-y-4">
      <div class="w-48 shrink-0 whitespace-nowrap">
        <p class="text-sm text-base-content/70">{locale.t("ringOut.raise")}</p>
        <p class="text-4xl font-semibold tabular-nums">{db(run.raiseDb)}</p>
      </div>
      <p class="flex min-h-14 min-w-60 flex-1 items-center text-lg" aria-live="polite">{locale.t(`ringOut.phase.${run.phase}`, { n: run.tone === undefined ? "" : hz(run.tone) })}</p>
      <button class="btn btn-error btn-xl" onclick={() => ringOut.stop()}><span class="icon-[material-symbols-light--stop-circle-outline] size-8"></span>{locale.t("ringOut.stop")} <kbd class="kbd kbd-sm text-base-content">Esc</kbd></button>
    </div>
  </section>
  {@render curves()}
  {@render filters(run.filters)}
{:else if run.outcome !== undefined}
  <div role="alert" class={["alert", good ? "alert-success" : alarming ? "alert-error text-lg" : "alert-warning"]}>
    <span>{locale.t(`ringOut.outcome.${run.outcome}`, { n: plain(run.quietAt ?? 0) })}</span>
  </div>
  <div class="grid gap-4 lg:grid-cols-2">
    <section class="card card-border bg-base-200">
      <div class="card-body">
        <h3 class="card-title">{locale.t("ringOut.result")}</h3>
        <dl class="grid grid-cols-[auto_1fr] gap-x-6 gap-y-1 tabular-nums">
          <dt>{locale.t("ringOut.limitBefore")}</dt>
          <dd class="font-semibold">{run.limitBefore === undefined ? locale.t("ringOut.never") : db(run.limitBefore)}</dd>
          <dt>{locale.t("ringOut.quietAt")}</dt>
          <dd class="font-semibold">{run.quietAt === undefined ? "–" : db(run.quietAt)}</dd>
          {#if change !== undefined && run.filters.length > 0}
            <dt>{locale.t("ringOut.change")}</dt><dd class="font-semibold">{locale.t("ringOut.changeAt", { n: locale.number(change.strongestDb, 1), hz: hz(change.atHz) })}</dd>
          {/if}
          {#if run.spared > 0}<dt>{locale.t("ringOut.spared")}</dt><dd class="font-semibold">{run.spared}</dd>{/if}
        </dl>
        <p class="text-sm text-base-content/70">{locale.t("ringOut.resultHint")}</p>
        <div class="card-actions mt-auto">
          <button class="btn btn-primary" onclick={() => ringOut.clear()}>{locale.t(run.filters.length > 0 ? "ringOut.keep" : "ringOut.done")}</button>
          {#if run.filters.length > 0 || run.outcome === "stubborn"}<button class="btn" disabled={!device.editable} onclick={() => ringOut.discard()}>{locale.t("ringOut.discard")}</button>{/if}
        </div>
      </div>
    </section>
    <section class="card card-border bg-base-200"><div class="card-body"><h3 class="card-title">{locale.t("ringOut.filters")}</h3>{@render filters(run.filters, true)}</div></section>
  </div>
  {@render curves()}
{/if}
