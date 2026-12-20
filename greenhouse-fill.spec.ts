import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { expect, test } from "@playwright/test";
import { fillGreenhouseForm } from "../../src/core/ats/greenhouse/fill";
import type { FillResult, FillStep } from "../../src/core/apply/plan";
import type { FieldType, FormField, JobPosting } from "../../src/core/jobs/posting";

const field = (id: string, label: string, type: FieldType): FormField => ({
  id,
  section: "application",
  label,
  description: "",
  required: false,
  type,
  options: [],
});

const posting: JobPosting = {
  key: "greenhouse-4012345",
  ats: "greenhouse",
  url: "https://job-boards.greenhouse.io/acme/jobs/4012345",
  formUrl: pathToFileURL(join(import.meta.dirname, "fixtures", "greenhouse-form.html")).href,
  title: "Senior Robot Wrangler",
  company: "Acme",
  location: "Springfield, IL",
  description: "",
  fields: [
    field("first_name", "First Name", "text"),
    field("email", "Email", "text"),
    field("phone", "Phone", "text"),
    field("location", "Location (City)", "text"),
    field("resume", "Resume/CV", "file"),
    field("cover_letter", "Cover Letter", "file"),
    field("question_802", "Why Acme?", "textarea"),
    field("question_801", "Are you open to relocation?", "single-select"),
    field("question_803", "Which have you used?", "multi-select"),
    field("hispanic_ethnicity", "Are you Hispanic/Latino?", "single-select"),
    field("race", "Race", "single-select"),
    field("demographic_4033064002", "Gender", "single-select"),
  ],
};

let dir: string;
let resumePath: string;
test.beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "pingpong-fill-"));
  resumePath = join(dir, "resume.pdf");
  await writeFile(resumePath, "%PDF-1.4\n%%EOF");
});
test.afterEach(() => rm(dir, { recursive: true, force: true }));

async function fill(page: import("@playwright/test").Page, steps: FillStep[], country = "United States") {
  const results: FillResult[] = [];
  for await (const r of fillGreenhouseForm(page, posting, steps, { resume: { path: resumePath, fileName: "alex-kim.pdf" }, country }))
    results.push(r);
  return results;
}

const byField = (results: FillResult[]) => Object.fromEntries(results.map((r) => [r.fieldId, r]));

test("given a plan, then every kind of field is filled and read back, the resume is attached, and nothing is submitted", async ({ page }) => {
  const results = await fill(page, [
    { fieldId: "first_name", type: "text", text: "Alex" },
    { fieldId: "email", type: "text", text: "alex@example.com" },
    { fieldId: "phone", type: "text", text: "4085550100" },
    { fieldId: "location", type: "text", text: "San Jose, CA" },
    { fieldId: "resume", type: "upload", file: "resume" },
    { fieldId: "cover_letter", type: "text", text: "Dear Acme,\nI wrangle robots.\nAlex" },
    { fieldId: "question_802", type: "text", text: "I build robots." },
    { fieldId: "question_801", type: "choose", labels: ["Yes"], multiple: false },
    { fieldId: "question_803", type: "choose", labels: ["Rust", "Go"], multiple: true },
    { fieldId: "hispanic_ethnicity", type: "choose", labels: ["No"], multiple: false },
    { fieldId: "race", type: "choose", labels: ["Asian"], multiple: false },
    { fieldId: "demographic_4033064002", type: "choose", labels: ["Man"], multiple: false },
  ]);
  // The last word on each field counts: a value lost after filling is filled again.
  const r = byField(results);
  expect(Object.values(r).filter((x) => x.status !== "filled")).toEqual([]);
  expect(await page.locator("#first_name").inputValue()).toBe("Alex");
  expect(r.phone?.shown).toBe("(408) 555-0100");
  expect(r.location?.shown).toBe("San Jose, California, United States");
  expect(r.resume?.shown).toBe("alex-kim.pdf");
  expect(r.country).toMatchObject({ status: "filled", label: "Phone country" });
  expect(r.question_803?.shown).toBe("Rust, Go");
  expect(await page.locator("#cover_letter_text").inputValue()).toContain("I wrangle robots.");
  expect(await page.evaluate(() => (window as unknown as { submitted: boolean }).submitted)).toBe(false);
});

test("given a choice the form doesn't offer, or a field the page doesn't have, then that field fails and the rest are still filled", async ({ page }) => {
  const results = byField(
    await fill(page, [
      { fieldId: "question_801", type: "choose", labels: ["Maybe"], multiple: false },
      { fieldId: "question_999", type: "text", text: "?" },
      { fieldId: "first_name", type: "text", text: "Alex" },
    ]),
  );
  expect(results.question_801).toMatchObject({ status: "failed" });
  expect(results.question_999).toMatchObject({ status: "failed" });
  expect(results.first_name).toMatchObject({ status: "filled", shown: "Alex" });
});

test("given an answer longer than the box takes, then that field fails saying by how much, rather than going in cut off", async ({ page }) => {
  const results = byField(
    await fill(page, [
      { fieldId: "first_name", type: "text", text: "x".repeat(300) },
      { fieldId: "email", type: "text", text: "x".repeat(255) },
    ]),
  );
  expect(results.first_name).toMatchObject({ status: "failed" });
  expect(results.first_name!.problem).toMatch(/300\b.*\b255/);
  expect(results.email).toMatchObject({ status: "filled" });
  expect(await page.locator("#first_name").inputValue()).toBe("");
});

const shownIn = (page: import("@playwright/test").Page, labelId: string) =>
  page.locator(`#${labelId} ~ .select__control .select__single-value`).textContent();

test("given the page loses or changes values after they were filled, then the last pass puts back only what is wrong", async ({ page }) => {
  const r = byField(
    await fill(page, [
      { fieldId: "phone", type: "text", text: "4085550100" },
      { fieldId: "location", type: "text", text: "San Jose, CA" },
      { fieldId: "question_803", type: "choose", labels: ["Rust", "Go"], multiple: true },
      { fieldId: "cover_letter", type: "text", text: "Dear Acme." },
      { fieldId: "question_802", type: "text", text: "I build robots." },
    ]),
  );
  expect(Object.values(r).filter((x) => x.status !== "filled")).toEqual([]);
  expect(r.question_803?.shown).toBe("Rust, Go");
  expect(await page.locator("#cover_letter_text").inputValue()).toBe("Dear Acme.");
  // What the page shows, not only what was reported.
  expect(await shownIn(page, "candidate-location-label")).toBe("San Jose, California, United States");
  expect(await shownIn(page, "country-label")).toBe("+1");
});

test("given a question that appears only once a later one is answered, then the last pass fills it", async ({ page }) => {
  const r = byField(
    await fill(page, [
      { fieldId: "race", type: "choose", labels: ["Asian"], multiple: false },
      { fieldId: "hispanic_ethnicity", type: "choose", labels: ["No"], multiple: false },
    ]),
  );
  expect(r.race).toMatchObject({ status: "filled", shown: "Asian" });
});

test("given the country written as USA, then the phone country is still found", async ({ page }) => {
  const results = byField(await fill(page, [{ fieldId: "phone", type: "text", text: "4085550100" }], "USA"));
  expect(results.country).toMatchObject({ status: "filled" });
});
