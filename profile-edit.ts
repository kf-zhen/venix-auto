/** Deleting a profile takes its full name typed out, so a slip of the mouse can't delete one. */
export function deleteConfirmed(typed: string, name: string): boolean {
  return typed.trim() !== "" && typed.trim() === name.trim();
}

/**
 * Enter in a one-line box would send the whole form; a profile has many fields, so only the Save button saves.
 * Buttons keep Enter, and multi-line boxes keep it for new lines.
 */
export function stopsEnter(tagName: string): boolean {
  return tagName === "INPUT";
}

/** For a form's onKeyDown. */
export function keepEnterFromSaving(e: { key: string; target: EventTarget; preventDefault: () => void }): void {
  if (e.key === "Enter" && stopsEnter((e.target as HTMLElement).tagName)) e.preventDefault();
}

/** Whether the form differs from what was saved; a field typed in and put back is not a change. */
export function unsaved(saved: unknown, current: unknown): boolean {
  return !same(saved, current);
}

function same(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const x = a as Record<string, unknown>;
  const y = b as Record<string, unknown>;
  // A key set to undefined counts as missing, as it is once saved.
  return [...new Set([...Object.keys(x), ...Object.keys(y)])].every((k) => same(x[k], y[k]));
}

/** A field left blank, or a list with nothing in it, shown so it stands out. */
export function notEntered(value: string | readonly string[]): boolean {
  return typeof value === "string" ? value.trim() === "" : value.length === 0;
}

/** The color that marks what is not entered. */
export const NOT_ENTERED = "text-amber-600 dark:text-amber-400";
/** The border that marks a box with nothing entered. */
export const NOT_ENTERED_BOX = "border-amber-400 dark:border-amber-500/70";
