/**
 * The mouse wheel on a control: one notch, one device step. A turn belongs to the control the user had moved the
 * pointer onto before it began, so a page that scrolls past under a still pointer never changes a value.
 */

/** A longer pause ends a turn: the next notch is a new one, and a new undo step. */
const PAUSE_MS = 600;
/** How long the pointer has to have been on the control. */
const REST_MS = 150;

export interface Turn<T> {
  /** The control this turn belongs to; `undefined`: it scrolls the page. */
  readonly owner: T | undefined;
  readonly gesture: string;
}

export class WheelTurns<T> {
  #aimed: { readonly target: T; readonly since: number } | undefined;
  #place = "";
  #turn: Turn<T> = { owner: undefined, gesture: "" };
  #last = Number.NEGATIVE_INFINITY;

  /** The pointer is at `x`, `y`, over `target`. Browsers also report a move when only the page moved: same place, no aim. */
  moved(target: T | undefined, x: number, y: number, at: number): void {
    const place = `${x},${y}`;
    if (place === this.#place) return;
    this.#place = place;
    if (target !== this.#aimed?.target) this.#aimed = target === undefined ? undefined : { target, since: at };
  }

  turned(at: number): Turn<T> {
    if (at - this.#last > PAUSE_MS) {
      const aimed = this.#aimed;
      const owner = aimed !== undefined && at - aimed.since >= REST_MS ? aimed.target : undefined;
      this.#turn = { owner, gesture: crypto.randomUUID() };
      // after a page scroll the pointer has to be moved onto a control again
      if (owner === undefined) this.#aimed = undefined;
    }
    this.#last = at;
    return this.#turn;
  }
}

/** A wheel's notch comes as one large event, a touchpad's stroke as many small ones, which are added up. */
const NOTCH = 100;
const LARGE = 50;
export class Notches {
  #rest = 0;
  /** Whole notches, up positive. */
  count(delta: number, byLine: boolean): number {
    if (delta === 0) return 0;
    if (byLine || Math.abs(delta) >= LARGE) {
      this.#rest = 0;
      return -Math.sign(delta) * Math.max(1, byLine ? 1 : Math.round(Math.abs(delta) / NOTCH));
    }
    if (Math.sign(delta) !== Math.sign(this.#rest)) this.#rest = 0;
    this.#rest += delta;
    const whole = Math.trunc(this.#rest / LARGE);
    this.#rest -= whole * LARGE;
    return whole === 0 ? 0 : -whole;
  }
}

const turns = new WheelTurns<Element>();
const controls = new Map<Element, (event: WheelEvent, gesture: string) => void>();

function controlAt(target: EventTarget | null): Element | undefined {
  for (let element = target instanceof Element ? target : null; element !== null; element = element.parentElement) if (controls.has(element)) return element;
  return undefined;
}
const onMove = (event: PointerEvent): void => turns.moved(controlAt(event.target), event.clientX, event.clientY, event.timeStamp);
function onWheel(event: WheelEvent): void {
  if (event.ctrlKey) return; // the browser's zoom
  const { owner, gesture } = turns.turned(event.timeStamp);
  if (owner !== undefined && owner === controlAt(event.target)) controls.get(owner)?.(event, gesture);
}

/** An open list scrolls; its choice is made by a click. */
const listOpen = (element: Element): boolean => element instanceof HTMLSelectElement && CSS.supports("selector(:open)") && element.matches(":open");

/** `onstep` gets device steps, ten per notch with Shift; `undefined`: the control takes none at the moment. */
export function wheelSteps(onstep: () => ((steps: number, gesture: string) => void) | undefined): (element: Element) => () => void {
  return (element) => {
    const notches = new Notches();
    if (controls.size === 0) {
      window.addEventListener("pointermove", onMove, { capture: true, passive: true });
      window.addEventListener("wheel", onWheel, { capture: true, passive: false });
    }
    controls.set(element, (event, gesture) => {
      if (listOpen(element)) return;
      const step = onstep();
      if (step === undefined) return;
      event.preventDefault();
      // browsers turn the wheel sideways while Shift is held
      const count = notches.count(event.deltaY || event.deltaX, event.deltaMode !== WheelEvent.DOM_DELTA_PIXEL);
      if (count !== 0) step(count * (event.shiftKey ? 10 : 1), gesture);
    });
    return () => {
      controls.delete(element);
      if (controls.size > 0) return;
      window.removeEventListener("pointermove", onMove, { capture: true });
      window.removeEventListener("wheel", onWheel, { capture: true });
    };
  };
}
