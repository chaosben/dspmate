<script lang="ts">
  import type { BlockInstance } from "../profiles/types.ts";
  import { device } from "./device.svelte.ts";
  import { dynamicsOf, timeCourse, type DynamicsHandle } from "./dynamics.ts";
  import { locale } from "./locale.svelte.ts";
  import { constraintsOf } from "./strip-view.ts";

  interface Props {
    block: BlockInstance;
    path: string;
    /** Bends a wanted value, e.g. a tool rule. */
    bend: (field: string, wanted: number) => number;
  }
  let { block, path, bend }: Props = $props();

  const PAD = { left: 34, right: 14, top: 10, bottom: 20 };
  let width = $state(500);
  let height = $state(300);
  const values = $derived(device.values(path));
  const curve = $derived(dynamicsOf(block.type, constraintsOf(block), values));
  const course = $derived(timeCourse(values));
  const [low, high] = $derived([curve?.low ?? 0, curve?.high ?? 1]);
  const inner = $derived(Math.max(1, width - PAD.left - PAD.right));
  const tall = $derived(Math.max(1, height - PAD.top - PAD.bottom));

  const xOf = (db: number): number => PAD.left + ((db - low) / (high - low)) * inner;
  const yOf = (db: number): number => PAD.top + ((high - db) / (high - low)) * tall;
  /** A handle stays inside the picture. */
  const inside = (y: number): number => Math.min(PAD.top + tall, Math.max(PAD.top, y));
  const lines = $derived(Array.from({ length: Math.floor((high - low) / 20) + 1 }, (_, n) => Math.ceil(low / 20) * 20 + n * 20).filter((db) => db <= high));

  const POINTS = 200;
  const line = $derived.by(() => {
    if (curve === undefined) return "";
    return Array.from({ length: POINTS + 1 }, (_, n) => {
      const input = low + (n / POINTS) * (high - low);
      return `${n === 0 ? "M" : "L"}${xOf(input).toFixed(1)} ${Math.min(height + 20, yOf(Math.max(-200, curve.transfer(input)))).toFixed(1)}`;
    }).join("");
  });

  const STRIP = 56;
  const timeX = (ms: number): number => PAD.left + (ms / (course?.total ?? 1)) * inner;
  /** The gain over time: a gate opens while it is loud, the others pull down. */
  const effect = $derived.by(() => {
    if (course === undefined) return "";
    const opens = block.type === "noiseGate";
    return Array.from({ length: POINTS + 1 }, (_, n) => {
      const ms = (n / POINTS) * course.total;
      const share = course.effect(ms);
      return `${n === 0 ? "M" : "L"}${timeX(ms).toFixed(1)} ${(8 + (opens ? 1 - share : share) * 30).toFixed(1)}`;
    }).join("");
  });
  const duration = (ms: number): string => (ms >= 1000 ? `${locale.number(ms / 1000, 1)} s` : `${locale.number(ms, 0)} ms`);

  let drag: { field: string; gesture: string; dx: number; dy: number } | undefined;
  function down(event: PointerEvent, handle: DynamicsHandle): void {
    if (!device.editable || event.button !== 0) return;
    (event.currentTarget as Element).setPointerCapture(event.pointerId);
    drag = { field: handle.field, gesture: crypto.randomUUID(), dx: event.offsetX - xOf(handle.input), dy: event.offsetY - inside(yOf(handle.output)) };
  }
  function move(event: PointerEvent, handle: DynamicsHandle): void {
    if (drag?.field !== handle.field) return;
    const input = low + ((event.offsetX - drag.dx - PAD.left) / inner) * (high - low);
    const output = high - ((event.offsetY - drag.dy - PAD.top) / tall) * (high - low);
    const next = bend(handle.field, handle.at(input, output));
    if (next !== values[handle.field]) device.set(path, { [handle.field]: next }, drag.gesture);
  }
</script>

{#if curve !== undefined}
  <figure class="flex min-h-72 min-w-0 flex-1 flex-col gap-1 @max-6xl:short:min-h-52">
    <div class="relative min-h-0 w-full flex-1 overflow-hidden rounded-box bg-base-300" bind:clientWidth={width} bind:clientHeight={height}>
      <svg {width} {height} role="img" aria-label={locale.t("levelCurve")} class="absolute inset-0 block">
        {#each lines as db (db)}
          <line x1={xOf(db)} x2={xOf(db)} y1={PAD.top} y2={PAD.top + tall} class={db === 0 ? "stroke-base-content/40" : "stroke-base-content/15"} />
          <line x1={PAD.left} x2={PAD.left + inner} y1={yOf(db)} y2={yOf(db)} class={db === 0 ? "stroke-base-content/40" : "stroke-base-content/15"} />
          <text x={xOf(db)} y={height - 6} text-anchor="middle" class="fill-base-content/70 text-[11px]">{db}</text>
          <text x={PAD.left - 6} y={yOf(db) + 4} text-anchor="end" class="fill-base-content/70 text-[11px]">{db}</text>
        {/each}
        <line x1={xOf(low)} y1={yOf(low)} x2={xOf(high)} y2={yOf(high)} class="stroke-base-content/40" stroke-dasharray="4 4" />
        <svg x="0" y="0" {width} height={PAD.top + tall}><path d={line} class="fill-none stroke-base-content" stroke-width="2" stroke-linejoin="round" /></svg>
        {#each curve.handles as handle (handle.field)}
          {const y = $derived(inside(yOf(handle.output)))}
          <!-- the same values stand in the fields beside, which is where a keyboard reaches them -->
          <!-- svelte-ignore a11y_no_static_element_interactions -->
          <g
            class={["touch-none", device.editable && (handle.field === "ratio" ? "cursor-ns-resize" : "cursor-ew-resize")]}
            onpointerdown={(event) => down(event, handle)}
            onpointermove={(event) => move(event, handle)}
            onpointerup={() => (drag = undefined)}
            onpointercancel={() => (drag = undefined)}
          >
            <circle cx={xOf(handle.input)} cy={y} r="20" class="fill-transparent" />
            <circle cx={xOf(handle.input)} cy={y} r="11" class="fill-primary" />
            <text x={xOf(handle.input)} y={y + 4} text-anchor="middle" class="pointer-events-none fill-primary-content text-[11px] font-semibold">{handle.mark}</text>
          </g>
        {/each}
      </svg>
    </div>
    {#if course !== undefined}
      <div class="shrink-0 overflow-hidden rounded-box bg-base-300">
        <svg {width} height={STRIP} role="img" aria-label={locale.t("timeCourse")} class="block">
          <rect x={timeX(0)} y="4" width={timeX(course.loud) - timeX(0)} height="38" class="fill-base-content/10" />
          <path d={effect} class="fill-none stroke-primary" stroke-width="2" />
          <text x={timeX(0) + 4} y={STRIP - 3} class="fill-base-content/70 text-[11px]">{locale.t("loudPassage")}</text>
          <text x={PAD.left + inner} y={STRIP - 3} text-anchor="end" class="fill-base-content/70 text-[11px]">{duration(course.total)}</text>
        </svg>
      </div>
    {/if}
    <figcaption class="text-xs text-base-content/70">{locale.t("approximate")}&nbsp;{locale.t("levelHint")}</figcaption>
  </figure>
{/if}
