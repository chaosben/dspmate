<script lang="ts">
  import { positionOf, stepped, valueAt, type NumericConstraint } from "../catalogue/index.ts";
  import { wheelSteps } from "./wheel.ts";

  /**
   * One control for faders, bands and parameters. A press never moves it: only dragging does, by the
   * distance dragged, and the wheel. On a live system a stray tap must not jump a level.
   */
  interface Props {
    constraint: NumericConstraint;
    value: number;
    /** Accessible name. */
    label: string;
    /** The value as text, for screen readers. */
    text: string;
    vertical?: boolean;
    /** Lies over a meter: fills its box and draws no groove of its own. */
    overlay?: boolean;
    disabled?: boolean;
    /** A double click returns to it. */
    neutral?: number;
    /** Marks beside a vertical control. */
    marks?: readonly number[];
    class?: string;
    onchange: (value: number, gesture: string) => void;
  }
  let { constraint, value, label, text, vertical = false, overlay = false, disabled = false, neutral, marks = [], class: extra = "", onchange }: Props = $props();

  let track: HTMLElement | undefined;
  let drag: { pointer: number; at: number; from: number; gesture: string } | undefined;
  let gesture = "";
  const position = $derived(positionOf(constraint, value));
  const zero = $derived(neutral === undefined ? 0 : positionOf(constraint, neutral));

  function change(next: number, token: string): void {
    if (next !== value) onchange(next, token);
  }
  function down(event: PointerEvent): void {
    if (disabled || event.button !== 0) return;
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
    drag = { pointer: event.pointerId, at: vertical ? event.clientY : event.clientX, from: position, gesture: crypto.randomUUID() };
  }
  function move(event: PointerEvent): void {
    if (drag === undefined || event.pointerId !== drag.pointer || track === undefined || disabled) return;
    const box = track.getBoundingClientRect();
    const moved = vertical ? (drag.at - event.clientY) / box.height : (event.clientX - drag.at) / box.width;
    change(valueAt(constraint, drag.from + moved), drag.gesture);
  }
  const KEYS: Readonly<Record<string, number>> = { ArrowUp: 1, ArrowRight: 1, ArrowDown: -1, ArrowLeft: -1, PageUp: 10, PageDown: -10 };
  function key(event: KeyboardEvent): void {
    const count = KEYS[event.key];
    if (count === undefined || disabled) return;
    event.preventDefault();
    if (!event.repeat) gesture = crypto.randomUUID();
    change(stepped(constraint, value, count), gesture);
  }
</script>

<div
  role="slider"
  tabindex={disabled ? -1 : 0}
  aria-label={label}
  aria-orientation={vertical ? "vertical" : "horizontal"}
  aria-valuemin="0"
  aria-valuemax="100"
  aria-valuenow={Math.round(position * 100)}
  aria-valuetext={text}
  aria-disabled={disabled}
  class={[
    "group relative rounded-field outline-offset-2 select-none focus-visible:outline-2 focus-visible:outline-primary",
    vertical ? "h-full w-10 touch-none py-3" : ["w-full touch-pan-y px-2", overlay ? "h-full" : "h-8"],
    disabled ? "opacity-50" : vertical ? "cursor-ns-resize" : "cursor-ew-resize",
    extra,
  ]}
  onpointerdown={down}
  onpointermove={move}
  onpointerup={() => (drag = undefined)}
  onpointercancel={() => (drag = undefined)}
  onkeydown={key}
  {@attach wheelSteps(() => (disabled ? undefined : (count, token) => change(stepped(constraint, value, count), token)))}
  ondblclick={() => neutral !== undefined && !disabled && change(neutral, crypto.randomUUID())}
>
  <div bind:this={track} class="relative h-full w-full">
    {#if vertical}
      {#each marks as mark (mark)}
        <span class="absolute left-0 w-full border-t border-base-content/20" style:bottom="{positionOf(constraint, mark) * 100}%">
          {#if marks.length > 1}<span class="absolute right-full -translate-y-1/2 pr-1 text-[10px] leading-none text-base-content/70 tabular-nums" aria-hidden="true">{mark > 0 ? `+${mark}` : mark}</span>{/if}
        </span>
      {/each}
      <span class="absolute inset-y-0 left-1/2 w-1 -translate-x-1/2 rounded-full bg-base-content/20"></span>
      <span
        class="absolute left-1/2 w-1 -translate-x-1/2 bg-primary"
        style:bottom="{Math.min(position, zero) * 100}%"
        style:height="{Math.abs(position - zero) * 100}%"
      ></span>
      <span
        class="absolute left-1/2 flex h-5 w-8 -translate-x-1/2 translate-y-1/2 items-center rounded-field border border-base-100 bg-base-content shadow"
        style:bottom="{position * 100}%"><span class="h-0.5 w-full bg-base-100"></span></span
      >
    {:else}
      {#if !overlay}<span class="absolute inset-x-0 top-1/2 h-1 -translate-y-1/2 rounded-full bg-base-content/20"></span>{/if}
      {#if neutral !== undefined}<span class={["absolute top-1/2 w-px -translate-y-1/2 bg-base-content/40", overlay ? "h-full" : "h-4"]} style:left="{zero * 100}%"></span>{/if}
      {#if !overlay}
        <span
          class="absolute top-1/2 h-1 -translate-y-1/2 bg-primary"
          style:left="{Math.min(position, zero) * 100}%"
          style:width="{Math.abs(position - zero) * 100}%"
        ></span>
      {/if}
      <span
        class={["absolute top-1/2 flex w-3.5 -translate-x-1/2 -translate-y-1/2 justify-center rounded-field border border-base-100 bg-base-content shadow", overlay ? "h-full" : "h-6"]}
        style:left="{position * 100}%">{#if overlay}<span class="h-full w-0.5 bg-base-100"></span>{/if}</span
      >
    {/if}
  </div>
</div>
