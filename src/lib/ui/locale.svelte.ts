import type { NumericConstraint, ParamId } from "../catalogue/index.ts";
import { GUIDES, type FrequencyGuide } from "./frequency-guides.ts";
import { formatNumber, lengthUnitOf, parseNumber, type LengthUnit, type NumberWords } from "./format.ts";
import { blockLabel, parameterLabel, valueLabel, type LabelledBlock } from "./labels.ts";
import { MESSAGES, type Language, type MessageKey } from "./messages.ts";

const STORED = "language";
/** The former name is read as well: choices made before the renaming stay. */
const PREFIXES = ["dspmate.", "dspconfig."] as const;
/** A browser may refuse storage; the choice then lasts as long as the page. */
export function remembered(key: string): string | undefined {
  try {
    return PREFIXES.map((prefix) => localStorage.getItem(prefix + key)).find((value) => value !== null) ?? undefined;
  } catch {
    return undefined;
  }
}
export function remember(key: string, value: string): void {
  try {
    localStorage.setItem(PREFIXES[0] + key, value);
  } catch {
    // nothing to do
  }
}

function initial(): Language {
  const chosen = remembered(STORED);
  return chosen === "de" || chosen === "en" ? chosen : navigator.language.startsWith("de") ? "de" : "en";
}

const LENGTH = "length";
const DELAY_SHOWN = "delay";
/** How a delay is shown: in ms or as a distance, and in which unit of length. */
class DelayUnit {
  readonly automatic: LengthUnit = lengthUnitOf(navigator.languages);
  chosen = $state<LengthUnit | "auto">(((stored) => (stored === "m" || stored === "ft" ? stored : "auto"))(remembered(LENGTH)));
  asLength = $state(remembered(DELAY_SHOWN) === "length");
  readonly length: LengthUnit = $derived(this.chosen === "auto" ? this.automatic : this.chosen);

  choose(unit: string): void {
    this.chosen = unit === "m" || unit === "ft" ? unit : "auto";
    remember(LENGTH, this.chosen);
  }
  show(asLength: boolean): void {
    this.asLength = asLength;
    remember(DELAY_SHOWN, asLength ? "length" : "ms");
  }
}
export const delayUnit = new DelayUnit();

class Locale {
  language = $state<Language>(initial());

  choose(language: Language): void {
    this.language = language;
    remember(STORED, language);
  }

  /** `{n}` and other marks in the text are replaced by the values given. */
  t = (key: MessageKey, values: Readonly<Record<string, string | number>> = {}): string =>
    Object.entries(values).reduce((text, [name, value]) => text.replaceAll(`{${name}}`, String(value)), MESSAGES[this.language][key]);

  number = (value: number, digits: number): string =>
    value.toLocaleString(this.language, { minimumFractionDigits: digits, maximumFractionDigits: digits });

  get #words(): NumberWords {
    return { off: this.t("off"), number: this.number };
  }

  /** A parameter's value with its unit, in the device's resolution. */
  value = (parameter: ParamId, constraint: NumericConstraint, value: number): string =>
    formatNumber(parameter, constraint, value, this.#words, delayUnit.asLength ? delayUnit.length : undefined);
  parse = (parameter: ParamId, constraint: NumericConstraint, typed: string): number | undefined =>
    parseNumber(parameter, constraint, typed, delayUnit.asLength ? delayUnit.length : undefined);
  parameter = (id: ParamId): string => parameterLabel(id, this.language);
  block = (type: LabelledBlock): string => blockLabel(type, this.language);
  option = (value: string): string => valueLabel(value, this.language);
}

export const locale = new Locale();

const THEME = "theme";
class Theme {
  light = $state(remembered(THEME) === "light");
  choose(light: boolean): void {
    this.light = light;
    remember(THEME, light ? "light" : "dark");
  }
}
export const theme = new Theme();

const GUIDE = "guide";
/** The guide shown over the frequency responses, if any. */
class Guide {
  #id = $state(remembered(GUIDE) ?? "");
  readonly shown: FrequencyGuide | undefined = $derived(GUIDES.find(({ id }) => id === this.#id));
  choose(id: string): void {
    this.#id = id;
    remember(GUIDE, id);
  }
}
export const frequencyGuide = new Guide();
