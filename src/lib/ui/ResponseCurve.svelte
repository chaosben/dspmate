<script lang="ts">
  import type { SignalPath } from "../assistants/signal-path.ts";
  import { nearest, stepped, type BlockPath } from "../catalogue/index.ts";
  import { device } from "./device.svelte.ts";
  import type { GuideZone } from "./frequency-guides.ts";
  import GuideBar from "./GuideBar.svelte";
  import GuidePicker from "./GuidePicker.svelte";
  import { frequencyGuide, locale } from "./locale.svelte.ts";
  import { summed, type Response } from "../analysis/response.ts";
  import { soundCard } from "./sound-card.svelte.ts";
  import { SPECTRUM_DB } from "./spectrum-scale.ts";
  import SpectrumLayer from "./SpectrumLayer.svelte";
  import type { CurvePart } from "./strip-view.ts";
  import { wheelSteps } from "./wheel.ts";

  interface Props {
    parts: readonly CurvePart[];
    selected: BlockPath | undefined;
    /** Whose live signal stands behind the curve. */
    paths: readonly SignalPath[];
    /** Offers the guides that say what to do in which range. */
    guides?: boolean;
  }
  let { parts, selected = $bindable(), paths, guides = false }: Props = $props();

  const live = $derived(soundCard.hears(paths));
  const guide = $derived(guides ? frequencyGuide.shown : undefined);
  let pointed = $state.raw<GuideZone>();
  let held = $state.raw<GuideZone>();
  const zone = $derived(pointed ?? held);
  /** The live signal has a scale of its own on the right, guides a line above the plot, also while none is shown, so the curve never moves. */
  const PAD = $derived({ left: 34, right: live ? 30 : 10, top: guides ? 32 : 8, bottom: 20 });
  const LINES_LIVE = [0, -30, -60, SPECTRUM_DB];
  const [LOW, HIGH] = [20, 20000];
  const RANGE_DB = 18;
  let width = $state(800);
  let height = $state(260);
  const inner = $derived(Math.max(1, width - PAD.left - PAD.right));
  const tall = $derived(Math.max(1, height - PAD.top - PAD.bottom));

  const xOf = (frequency: number): number => PAD.left + (Math.log(frequency / LOW) / Math.log(HIGH / LOW)) * inner;
  const yOf = (db: number): number => PAD.top + ((RANGE_DB - db) / (2 * RANGE_DB)) * tall;
  const frequencyAt = (x: number): number => LOW * (HIGH / LOW) ** ((x - PAD.left) / inner);
  const dbAt = (y: number): number => RANGE_DB - ((y - PAD.top) / tall) * 2 * RANGE_DB;

  const POINTS = 240;
  function line(response: Response): string {
    return Array.from({ length: POINTS + 1 }, (_, n) => {
      const frequency = LOW * (HIGH / LOW) ** (n / POINTS);
      return `${n === 0 ? "M" : "L"}${xOf(frequency).toFixed(1)} ${Math.min(PAD.top + tall + 60, yOf(response(frequency))).toFixed(1)}`;
    }).join("");
  }
  const total = $derived(line(summed(parts.map((part) => part.response))));
  const single = $derived(parts.find((part) => part.path === selected));
  /** A filter's point sits on the zero line, a band's at its gain. */
  const handles = $derived(parts.flatMap(({ path, handle }) => (handle === undefined ? [] : [{ path, ...handle }])));
  type Handle = (typeof handles)[number];

  const LINES_HZ = [50, 100, 200, 500, 1000, 2000, 5000, 10000];
  const LINES_DB = [12, 6, 0, -6, -12];

  let drag: { path: BlockPath; gesture: string; dx: number; dy: number } | undefined;

  function down(event: PointerEvent, handle: Handle): void {
    if (!device.editable || event.button !== 0) return;
    selected = handle.path;
    (event.currentTarget as Element).setPointerCapture(event.pointerId);
    drag = { path: handle.path, gesture: crypto.randomUUID(), dx: event.offsetX - xOf(handle.frequency), dy: event.offsetY - yOf(handle.gain ?? 0) };
  }
  function move(event: PointerEvent, { path, limits, gain, frequency }: Handle): void {
    if (drag?.path !== path) return;
    const next: Record<string, number> = {};
    const wantedFrequency = frequencyAt(event.offsetX - drag.dx);
    if (limits["frequency"] !== undefined) next["frequency"] = nearest(limits["frequency"], wantedFrequency);
    if (gain !== undefined && limits["gain"] !== undefined) next["gain"] = nearest(limits["gain"], dbAt(event.offsetY - drag.dy));
    if (next["frequency"] !== frequency || next["gain"] !== gain) device.set(path, next, drag.gesture);
  }
  /** Q goes by ratio: its grid is far too fine for a wheel. */
  function turn({ path, limits, q }: Handle): ((count: number, gesture: string) => void) | undefined {
    const limit = limits["q"];
    if (q === undefined || limit === undefined || !device.editable) return undefined;
    return (count, gesture) => {
      selected = path;
      const wanted = nearest(limit, q * 1.08 ** count);
      device.set(path, { q: wanted === q ? stepped(limit, q, Math.sign(count)) : wanted }, gesture);
    };
  }
</script>

<figure class="flex min-h-fit min-w-0 flex-1 flex-col gap-1">
  <div class="relative min-h-54 w-full flex-1 rounded-box short:min-h-34 bg-base-300" bind:clientWidth={width} bind:clientHeight={height}>
    {#if live}<SpectrumLayer {paths} {width} {height} left={PAD.left} top={PAD.top} {inner} {tall} low={LOW} high={HIGH} />{/if}
    <!-- out of the flow, or its own height would keep the box from shrinking -->
    <svg {width} {height} role="img" aria-label={locale.t("curve")} class="absolute inset-0 block">
      {#if guide !== undefined && zone !== undefined}
        <rect x={xOf(zone.from)} y={PAD.top} width={xOf(zone.to) - xOf(zone.from)} height={tall} class="fill-base-content/10" />
      {/if}
      {#each LINES_HZ as hz (hz)}
        <line x1={xOf(hz)} x2={xOf(hz)} y1={PAD.top} y2={PAD.top + tall} class="stroke-base-content/15" />
        <text x={xOf(hz)} y={height - 6} text-anchor="middle" class="fill-base-content/70 text-[11px]">{hz >= 1000 ? `${hz / 1000}k` : hz}</text>
      {/each}
      {#each LINES_DB as db (db)}
        <line x1={PAD.left} x2={PAD.left + inner} y1={yOf(db)} y2={yOf(db)} class={db === 0 ? "stroke-base-content/40" : "stroke-base-content/15"} />
        <text x={PAD.left - 6} y={yOf(db) + 4} text-anchor="end" class="fill-base-content/70 text-[11px]">{db > 0 ? `+${db}` : db}</text>
      {/each}
      {#if live}
        {#each LINES_LIVE as db (db)}
          <text x={PAD.left + inner + 5} y={PAD.top + (db / SPECTRUM_DB) * tall + 4} class="fill-base-content/70 text-[11px]" aria-hidden="true">{db}</text>
        {/each}
      {/if}
      <svg x="0" y="0" {width} height={PAD.top + tall}>
        {#if single !== undefined}
          <path d="{line(single.response)}L{PAD.left + inner} {yOf(0)}L{PAD.left} {yOf(0)}Z" class="fill-primary/20" />
        {/if}
        <path d={total} class="fill-none stroke-base-content" stroke-width="2" stroke-linejoin="round" />
      </svg>
      {#each handles as handle (handle.path)}
        <!-- the same values stand in the fields below, which is where a keyboard reaches them -->
        <!-- svelte-ignore a11y_no_static_element_interactions -->
        <g
          class={["touch-none", device.editable && (handle.gain === undefined ? "cursor-ew-resize" : "cursor-move")]}
          onpointerdown={(event) => down(event, handle)}
          onpointermove={(event) => move(event, handle)}
          onpointerup={() => (drag = undefined)}
          onpointercancel={() => (drag = undefined)}
          {@attach wheelSteps(() => turn(handle))}
        >
          <circle cx={xOf(handle.frequency)} cy={yOf(handle.gain ?? 0)} r="20" class="fill-transparent" />
          <circle cx={xOf(handle.frequency)} cy={yOf(handle.gain ?? 0)} r="11" class={handle.path === selected ? "fill-primary" : "fill-base-100 stroke-base-content"} stroke-width="1.5" />
          <text
            x={xOf(handle.frequency)}
            y={yOf(handle.gain ?? 0) + 4}
            text-anchor="middle"
            class={["pointer-events-none text-[11px] font-semibold", handle.path === selected ? "fill-primary-content" : "fill-base-content"]}>{handle.mark}</text
          >
        </g>
      {/each}
    </svg>
    {#if guides}<GuidePicker onchoose={() => (pointed = held = undefined)} />{/if}
    {#if guide !== undefined}{#key guide}<GuideBar {guide} {xOf} {width} bind:pointed bind:held />{/key}{/if}
  </div>
  <figcaption class="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-base-content/70">
    <span>{locale.t("approximate")}{#if handles.length > 0 && device.editable}&nbsp;{locale.t("dragPoints")}{/if}</span>
    {#if live}
      <span class="flex items-center gap-1.5"><span class="size-2.5 rounded-selector bg-info"></span>{locale.t(`liveHint.${soundCard.way}`)}</span>
      <span class="join ml-auto" role="group" aria-label={locale.t("liveSignal")}>
        {#each ["fine", "thirds"] as const as style (style)}
          <button class={["btn join-item btn-xs", soundCard.style === style && "btn-primary"]} aria-pressed={soundCard.style === style} onclick={() => soundCard.show(style)}>{locale.t(`spectrum.${style}`)}</button>
        {/each}
      </span>
    {/if}
  </figcaption>
</figure>
