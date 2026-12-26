<script lang="ts">
  import { bandLevels, held, peaksOf, THIRDS, trace } from "../analysis/spectrum.ts";
  import type { SignalPath } from "../assistants/signal-path.ts";
  import { soundCard } from "./sound-card.svelte.ts";
  import { SPECTRUM_DB } from "./spectrum-scale.ts";

  /**
   * The live signal in front of the unit, drawn behind a frequency response. It paints a canvas of its own, 25 times a
   * second, and takes no part in Svelte's updates.
   */
  interface Props {
    paths: readonly SignalPath[];
    width: number;
    height: number;
    /** The plot within the box. */
    left: number;
    top: number;
    inner: number;
    tall: number;
    low: number;
    high: number;
  }
  let { paths, width, height, left, top, inner, tall, low, high }: Props = $props();

  const POINT_PX = 2;
  /** Per frame of 40 ms. */
  const FALL_DB = 0.6;
  const LABELS = 3;
  const LABEL_SEARCH = { overDb: 18, floorDb: -75 };
  const LABEL_WIDTH = 60;

  function live(canvas: HTMLCanvasElement): () => void {
    const context = canvas.getContext("2d");
    let peaks: Float32Array | undefined;
    if (context === null) return () => {};
    const yOf = (db: number): number => top + tall * Math.min(1, Math.max(0, db / SPECTRUM_DB));
    const xOf = (frequency: number): number => left + (Math.log(frequency / low) / Math.log(high / low)) * inner;

    function draw(): void {
      if (context === null) return;
      const ratio = devicePixelRatio;
      if (canvas.width !== Math.round(width * ratio) || canvas.height !== Math.round(height * ratio)) {
        canvas.width = Math.round(width * ratio);
        canvas.height = Math.round(height * ratio);
      }
      context.setTransform(ratio, 0, 0, ratio, 0, 0);
      context.clearRect(0, 0, width, height);
      const spectrum = soundCard.spectrum(paths);
      if (spectrum === undefined) return;
      const thirds = soundCard.style === "thirds";
      const levels = thirds ? Float32Array.from(bandLevels(spectrum, THIRDS)) : trace(spectrum, low, high, Math.max(10, Math.floor(inner / POINT_PX)));
      peaks = held(peaks, levels, FALL_DB);
      const colour = getComputedStyle(canvas).color;
      context.fillStyle = colour;
      context.strokeStyle = colour;
      context.lineWidth = 1;
      const base = top + tall;
      if (thirds) {
        const slot = xOf(THIRDS[1] ?? high) - xOf(THIRDS[0] ?? low);
        THIRDS.forEach((centre, n) => {
          const from = Math.max(left, xOf(centre) - slot / 2 + 1);
          const wide = Math.min(left + inner, xOf(centre) + slot / 2 - 1) - from;
          const y = yOf(levels[n] ?? SPECTRUM_DB);
          context.globalAlpha = 0.35;
          context.fillRect(from, y, wide, base - y);
          context.globalAlpha = 0.9;
          const mark = yOf(peaks?.[n] ?? SPECTRUM_DB);
          if (mark < base) context.fillRect(from, mark - 1, wide, 2);
        });
      } else {
        const step = inner / (levels.length - 1);
        context.beginPath();
        context.moveTo(left, base);
        levels.forEach((db, n) => context.lineTo(left + n * step, yOf(db)));
        context.lineTo(left + inner, base);
        context.closePath();
        context.globalAlpha = 0.35;
        context.fill();
        context.beginPath();
        peaks.forEach((db, n) => (n === 0 ? context.moveTo(left, yOf(db)) : context.lineTo(left + n * step, yOf(db))));
        context.globalAlpha = 0.9;
        context.stroke();
      }
      context.font = "11px sans-serif";
      context.textAlign = "center";
      context.globalAlpha = 1;
      // the accent colour is too pale for text on a light ground
      context.fillStyle = getComputedStyle(canvas.parentElement ?? canvas).color;
      const written: number[] = [];
      for (const { frequency, db } of peaksOf(spectrum, { ...LABEL_SEARCH, lowHz: low, highHz: high })) {
        if (written.length === LABELS) break;
        const x = Math.min(left + inner - LABEL_WIDTH / 2, Math.max(left + LABEL_WIDTH / 2, xOf(frequency)));
        if (written.some((other) => Math.abs(other - x) < LABEL_WIDTH)) continue;
        written.push(x);
        context.fillText(frequency >= 1000 ? `${(frequency / 1000).toFixed(2)} kHz` : `${Math.round(frequency)} Hz`, x, Math.max(top + 10, yOf(db) - 6));
      }
    }
    return soundCard.onFrame(draw);
  }
</script>

<canvas class="absolute inset-0 h-full w-full text-info" aria-hidden="true" {@attach live}></canvas>
