import { readFile } from "node:fs/promises";
import type { Locator, Page } from "playwright";
import type { FillFiles, FillResult, FillStep } from "../../apply/plan";
import type { JobPosting } from "../../jobs/posting";
import { pickPlace, readsBackAs } from "../../apply/places";

const WAIT = 5_000;
const UPLOAD_WAIT = 20_000;

/** The page's element id for a field: the API name, except where the page names it differently. */
function domId(fieldId: string): string {
  if (fieldId === "location") return "candidate-location";
  return /^demographic_(\d+)$/.exec(fieldId)?.[1] ?? fieldId;
}

class StepFailed extends Error {}

const byId = (page: Page, id: string) => page.locator(`[id="${id}"]`);
const controlOf = (input: Locator) => input.locator("xpath=ancestor::div[contains(@class,'select__control')][1]");
/** The element's text, or "" when the page still doesn't show it after a moment (a pick can render a tick late). */
async function text(l: Locator): Promise<string> {
  await l.first().waitFor({ state: "attached", timeout: 1_000 }).catch(() => {});
  return (await l.count()) === 0 ? "" : ((await l.first().textContent()) ?? "").trim();
}
const multiValues = async (input: Locator) =>
  (await controlOf(input).locator(".select__multi-value__label").allTextContents()).map((s) => s.trim());

/** Other ways a profile may write a country, by the name forms list it under. */
const COUNTRY_NAMES: Record<string, string> = {
  usa: "United States",
  us: "United States",
  "u.s.": "United States",
  "u.s.a.": "United States",
  "united states of america": "United States",
  uk: "United Kingdom",
  "great britain": "United Kingdom",
};

/** Opens a react-select combobox, clicks the option with exactly this label, and returns the option clicked. */
async function choose(page: Page, id: string, input: Locator, label: string, match: (option: string) => boolean = (o) => o === label): Promise<string> {
  await input.click({ timeout: WAIT });
  const options = byId(page, `react-select-${id}-listbox`).getByRole("option");
  await options.first().waitFor({ timeout: WAIT }).catch(() => {});
  const labels = (await options.allTextContents()).map((o) => o.trim());
  const index = labels.findIndex(match);
  if (index < 0) {
    await page.keyboard.press("Escape");
    throw new StepFailed(`The form has no option "${label}"`);
  }
  await options.nth(index).click({ timeout: WAIT });
  return labels[index]!;
}

/** Types into an autocomplete combobox and picks the suggestion for the same place. */
async function chooseSuggestion(page: Page, id: string, input: Locator, typed: string) {
  await input.click({ timeout: WAIT });
  await input.fill("", { timeout: WAIT }); // a retry must not type after what an earlier try left
  await input.pressSequentially(typed, { delay: 20 });
  const options = byId(page, `react-select-${id}-listbox`).getByRole("option");
  await options.first().waitFor({ timeout: 10_000 }).catch(() => {});
  const labels = (await options.allTextContents()).map((o) => o.trim());
  const index = pickPlace(typed, labels);
  if (index < 0) {
    await page.keyboard.press("Escape");
    throw new StepFailed(`No suggestion matches "${typed}"`);
  }
  await options.nth(index).click({ timeout: WAIT });
}

type Field = { page: Page; step: FillStep; id: string; input: Locator; files: FillFiles };

const digits = (s: string) => s.replace(/\D/g, "");

/** Types text into a box, unless the box would cut it off. */
async function type(box: Locator, text: string): Promise<void> {
  const limit = (await box.getAttribute("maxlength", { timeout: WAIT }))?.trim() ?? "";
  const max = /^\d+$/.test(limit) ? Number(limit) : Infinity; // the browser ignores a limit that isn't a number
  if (text.length > max) throw new StepFailed(`Too long for this box: ${text.length} characters, and it takes ${max}`);
  await box.fill(text, { timeout: WAIT });
}

/** Does the step in the page. */
async function act({ page, step, id, input, files }: Field): Promise<void> {
  if (step.type === "upload") {
    if (!files.resume) throw new StepFailed("The profile has no resume");
    await input.setInputFiles({ name: files.resume.fileName, mimeType: "application/pdf", buffer: await readFile(files.resume.path) });
    await uploaded(page, id, files.resume.fileName).waitFor({ timeout: UPLOAD_WAIT }).catch(() => {
      throw new StepFailed("The upload didn't finish");
    });
    return;
  }
  if (step.type === "choose") {
    // A multi-select stops offering what it already holds, so only what is missing is picked.
    const held = step.multiple ? await multiValues(input) : [];
    for (const label of step.labels.filter((l) => !held.includes(l))) await choose(page, id, input, label);
    return;
  }
  // Text: a file field takes it typed in by hand (the cover letter), an autocomplete takes a suggestion.
  if ((await input.getAttribute("type")) === "file") {
    // The text box appears once "Enter manually" is clicked, and the button goes away.
    if (!(await byId(page, `${id}_text`).isVisible())) await page.locator(`[data-testid="${id}-text"]`).click({ timeout: WAIT });
    await type(byId(page, `${id}_text`), step.text);
  } else if ((await input.getAttribute("role")) === "combobox") await chooseSuggestion(page, id, input, step.text);
  else await type(input, step.text);
}

const uploaded = (page: Page, id: string, fileName: string) =>
  page.locator(`[aria-labelledby="upload-label-${id}"] .file-upload__filename`).filter({ hasText: fileName });

/** Reads the field back as the page shows it; throws when it doesn't hold what the step put in. */
async function readBack({ page, step, id, input, files }: Field): Promise<string> {
  if (step.type === "upload") {
    const shown = uploaded(page, id, files.resume?.fileName ?? "");
    if ((await shown.count()) === 0) throw new StepFailed("The resume isn't attached");
    return text(shown.locator("p").first());
  }
  const control = controlOf(input);
  if (step.type === "choose") {
    if (step.multiple) {
      const shown = await multiValues(input);
      const missing = step.labels.filter((l) => !shown.includes(l));
      if (missing.length) throw new StepFailed(`Reads back without ${missing.join(", ")}`);
      return step.labels.join(", ");
    }
    const shown = await text(control.locator(".select__single-value"));
    if (shown !== step.labels[0]) throw new StepFailed(shown ? `Reads back as "${shown}"` : "Nothing is chosen");
    return shown;
  }
  if ((await input.getAttribute("type")) === "file") {
    const shown = await byId(page, `${id}_text`).inputValue();
    if (shown !== step.text) throw new StepFailed("Reads back differently");
    return shown;
  }
  if ((await input.getAttribute("role")) === "combobox" && step.type === "text") {
    const shown = await text(control.locator(".select__single-value"));
    if (!shown) throw new StepFailed("Nothing is picked");
    if (!readsBackAs(step.text, shown)) throw new StepFailed(`Reads back as "${shown}"`);
    return shown;
  }
  const shown = await input.inputValue();
  // Phone fields format the number as it is typed; the digits are what count.
  const same = (await input.getAttribute("type")) === "tel" ? digits(shown) === digits(step.text) : shown === step.text;
  if (!same) throw new StepFailed(shown ? `Reads back as "${shown}"` : "It is empty");
  return shown;
}

async function fieldFor(page: Page, step: FillStep, files: FillFiles): Promise<Field> {
  const id = domId(step.fieldId);
  const input = byId(page, id);
  // Some questions appear only once an earlier one is answered (race after Hispanic).
  await input.waitFor({ state: "attached", timeout: 3_000 }).catch(() => {
    throw new StepFailed("The field isn't on the page");
  });
  return { page, step, id, input, files };
}

/**
 * Does the phone country picker show the option that was chosen? Forms show the whole label ("United States +1"),
 * or a short form with its dial code ("+1", "US +1").
 */
async function phoneCountryReadsBack(page: Page, chosen: string): Promise<string | null> {
  const shown = await text(controlOf(byId(page, "country")).locator(".select__single-value"));
  const code = /\+\d+/.exec(chosen)?.[0];
  return shown && (shown === chosen || (code !== undefined && shown.includes(code))) ? shown : null;
}

/**
 * The phone's country code, a picker beside the phone number on newer forms. Returns the result and the option
 * chosen, or null when the form has no such picker.
 */
async function fillPhoneCountry(page: Page, written: string): Promise<{ result: FillResult; chosen: string | null } | null> {
  const country = COUNTRY_NAMES[written.trim().toLowerCase()] ?? written.trim();
  const input = byId(page, "country");
  if ((await input.count()) === 0 || (await input.getAttribute("role")) !== "combobox") return null;
  const base = { fieldId: "country", label: "Phone country" };
  try {
    const chosen = await choose(page, "country", input, country, (o) => o.toLowerCase().startsWith(`${country.toLowerCase()} `) || o.toLowerCase() === country.toLowerCase());
    const shown = await phoneCountryReadsBack(page, chosen);
    if (!shown) throw new StepFailed(`"${chosen}" wasn't picked`);
    return { result: { ...base, status: "filled", shown: `${country} (${shown})` }, chosen };
  } catch (e) {
    return { result: { ...base, status: "failed", shown: "", problem: problemOf(e) }, chosen: null };
  }
}

const problemOf = (e: unknown) =>
  e instanceof StepFailed ? e.message : `Couldn't fill it: ${(e instanceof Error ? e.message : String(e)).split("\n")[0]}`;

/**
 * Opens the form, fills each step and reads it back, yielding each field's result as it goes. A last pass
 * reads everything again and refills what the page lost, so a field can be reported twice: the last report
 * counts. Never submits: the page is left open for the person to check and send.
 */
export async function* fillGreenhouseForm(page: Page, posting: JobPosting, steps: FillStep[], files: FillFiles): AsyncGenerator<FillResult> {
  await page.goto(posting.formUrl, { waitUntil: "load" });
  await page.locator("form").first().waitFor({ timeout: 30_000 });
  // The form ignores input, or wipes it, until its scripts have taken over the page.
  await page.waitForLoadState("networkidle", { timeout: 15_000 }).catch(() => {});
  const labelOf = new Map(posting.fields.map((f) => [f.id, f.label]));
  const result = (step: FillStep, outcome: { shown: string } | { problem: unknown }): FillResult => {
    const base = { fieldId: step.fieldId, label: labelOf.get(step.fieldId) ?? step.fieldId };
    return "shown" in outcome
      ? { ...base, status: "filled", shown: outcome.shown }
      : { ...base, status: "failed", shown: "", problem: problemOf(outcome.problem) };
  };

  // A field that worked keeps its handle: some fields replace their input once filled (an upload shows the file name).
  const tried: { step: FillStep; filled: Field | null }[] = [];
  // The phone country: undefined when the form has no picker, null when picking failed.
  let phoneCountry: string | null | undefined;
  for (const step of steps) {
    if (step.fieldId === "phone") {
      const country = await fillPhoneCountry(page, files.country);
      if (country) {
        phoneCountry = country.chosen;
        yield country.result;
      }
    }
    try {
      const field = await fieldFor(page, step, files);
      await act(field);
      yield result(step, { shown: await readBack(field) });
      tried.push({ step, filled: field });
    } catch (e) {
      yield result(step, { problem: e });
      tried.push({ step, filled: null });
    }
  }

  // A last look at everything: a value the page lost or changed after filling is filled once more, and a
  // field that failed is tried once more (it may have appeared since, or its options loaded).
  for (const { step, filled } of tried) {
    try {
      if (filled && (await readBack(filled).then(() => true, () => false))) continue;
      if (!filled && step.type === "upload") {
        // The upload may have finished after the wait; once it has, its input is gone.
        const late = await readBack({ page, step, id: domId(step.fieldId), input: byId(page, domId(step.fieldId)), files }).catch(() => null);
        if (late !== null) {
          yield result(step, { shown: late });
          continue;
        }
      }
      const field = filled ?? (await fieldFor(page, step, files));
      await act(field);
      yield result(step, { shown: await readBack(field) });
    } catch (e) {
      yield result(step, { problem: e });
    }
  }
  // Last, since refilling other fields can reset it.
  if (phoneCountry !== undefined && (phoneCountry === null || !(await phoneCountryReadsBack(page, phoneCountry)))) {
    const again = await fillPhoneCountry(page, files.country);
    if (again) yield again.result;
  }
}
