/** Manufacturers who lent units so that DSPMate can support them; the start page thanks them by name. */
export interface Supporter {
  readonly manufacturer: string;
  /** What they contributed, German and English. */
  readonly contribution: readonly [de: string, en: string];
  readonly url?: string;
}

export const SUPPORTERS: readonly Supporter[] = [];
