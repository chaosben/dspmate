<script lang="ts">
  import type { ClassValue } from "svelte/elements";
  import { stepped, type NumericConstraint, type ParamId } from "../catalogue/index.ts";
  import { locale } from "./locale.svelte.ts";
  import { wheelSteps } from "./wheel.ts";

  interface Props {
    parameter: ParamId;
    constraint: NumericConstraint;
    value: number;
    label: string;
    disabled?: boolean;
    class?: ClassValue;
    onchange: (value: number, gesture?: string) => void;
  }
  let { parameter, constraint, value, label, disabled = false, class: extra = "w-24", onchange }: Props = $props();

  const shown = $derived(locale.value(parameter, constraint, value));
  /** What is being typed; `undefined` while nobody types. */
  let typed = $state<string>();
  const wrong = $derived(typed !== undefined && typed.trim() !== "" && locale.parse(parameter, constraint, typed) === undefined);

  function commit(): void {
    // the shown text may be rounded, so leaving it as it is must not change the value
    const next = typed === undefined || typed === shown ? undefined : locale.parse(parameter, constraint, typed);
    typed = undefined;
    if (next !== undefined && next !== value) onchange(next);
  }
</script>

<input
  type="text"
  class={["input input-sm text-right tabular-nums", wrong && "input-error", extra]}
  aria-label={label}
  aria-invalid={wrong}
  autocomplete="off"
  spellcheck="false"
  {disabled}
  value={typed ?? shown}
  onfocus={(event) => event.currentTarget.select()}
  oninput={(event) => (typed = event.currentTarget.value)}
  onblur={commit}
  {@attach wheelSteps(() =>
    disabled || typed !== undefined
      ? undefined
      : (count, gesture) => {
          const next = stepped(constraint, value, count);
          if (next !== value) onchange(next, gesture);
        },
  )}
  onkeydown={(event) => {
    if (event.key === "Enter") event.currentTarget.blur();
    if (event.key === "Escape") {
      typed = undefined;
      event.currentTarget.value = shown;
      event.currentTarget.blur();
    }
  }}
/>
