/**
 * A browser moves a switch at the click, before the app has agreed: a question may still be open, or the change
 * may be refused. `wanted` reads the click and puts the control back to what it showed, so that only the
 * device's value ever moves it. A radio button says with `data-on` whether it is the one that is on.
 */
export function wanted(input: HTMLInputElement): boolean {
  const { checked } = input;
  if (input.type === "radio") {
    for (const other of document.querySelectorAll<HTMLInputElement>(`input[type="radio"][name="${CSS.escape(input.name)}"]`)) other.checked = other.dataset["on"] === "true";
  } else input.checked = !checked;
  return checked;
}

export function wantedOption(select: HTMLSelectElement, shown: string): string {
  const { value } = select;
  select.value = shown;
  return value;
}
