import { z } from "zod";
import type { FieldKind } from "../../jobs/kinds";
import type { FieldType, FormField, FormSection, JobPosting, ReadJobError } from "../../jobs/posting";
import { err, ok, type Result } from "../../result";
import { decodeEntities, htmlToText } from "../../text/html";
import { greenhouseKey } from "./url";

const field = z.object({
  name: z.string(),
  type: z.string(),
  values: z.array(z.object({ label: z.string(), value: z.union([z.string(), z.number()]) })).default([]),
});
const question = z.object({
  label: z.string(),
  required: z.boolean().default(false),
  description: z.string().nullish(),
  fields: z.array(field),
});
const demographicQuestion = z.object({
  id: z.number(),
  label: z.string(),
  required: z.boolean().default(false),
  type: z.string(),
  answer_options: z.array(z.object({ id: z.number(), label: z.string() })),
});
const job = z.object({
  id: z.number().int().positive(),
  absolute_url: z.url({ protocol: /^https?$/ }),
  title: z.string(),
  company_name: z.string().nullish(),
  location: z.object({ name: z.string() }).nullish(),
  content: z.string().default(""),
  questions: z.array(question).default([]),
  location_questions: z.array(question).nullish(),
  compliance: z.array(z.object({ questions: z.array(question) })).nullish(),
  demographic_questions: z.object({ questions: z.array(demographicQuestion) }).nullish(),
});

const TYPES: Record<string, FieldType> = {
  input_text: "text",
  textarea: "textarea",
  input_file: "file",
  multi_value_single_select: "single-select",
  multi_value_multi_select: "multi-select",
};

/** Greenhouse's page caps every one-line box at 255 characters; the API doesn't say so. */
const TEXT_MAX_LENGTH = 255;

/** Greenhouse's standard fields, the same on every form. */
const STANDARD: Record<string, FieldKind> = {
  first_name: "first-name",
  last_name: "last-name",
  preferred_name: "preferred-first-name",
  email: "email",
  phone: "phone",
  resume: "resume",
  cover_letter: "cover-letter",
  location: "location",
  gender: "gender",
  race: "race",
  hispanic_ethnicity: "hispanic",
  veteran_status: "veteran",
  disability_status: "disability",
};

/**
 * One field per question, as the applicant sees it: hidden fields are left out, and where a question
 * offers alternatives (a resume file or pasted text) the first one is taken.
 */
function fromQuestion(q: z.infer<typeof question>, section: FormSection): FormField | null {
  const shown = q.fields.find((f) => f.type !== "input_hidden");
  if (!shown) return null;
  const kind = STANDARD[shown.name];
  const type = TYPES[shown.type] ?? "unknown";
  return {
    ...(kind ? { kind } : {}),
    id: shown.name,
    section,
    label: q.label,
    description: htmlToText(q.description ?? ""),
    required: q.required,
    type,
    options: shown.values.map((v) => ({ label: v.label, value: String(v.value) })),
    ...(type === "text" ? { maxLength: TEXT_MAX_LENGTH } : {}),
  };
}

/**
 * The page asks "Are you Hispanic/Latino?" before race and shows race only once it is answered, but the API
 * lists only race. These are the page's own options.
 */
const HISPANIC: FormField = {
  kind: "hispanic",
  id: "hispanic_ethnicity",
  section: "self-id",
  label: "Are you Hispanic/Latino?",
  description: "",
  required: false,
  type: "single-select",
  options: ["Yes", "No", "Decline To Self Identify"].map((label) => ({ label, value: label })),
};

function withHispanic(fields: (FormField | null)[]): (FormField | null)[] {
  if (fields.some((f) => f?.id === "hispanic_ethnicity")) return fields;
  return fields.flatMap((f) => (f?.id === "race" ? [HISPANIC, f] : [f]));
}

const fromDemographic = (q: z.infer<typeof demographicQuestion>): FormField => ({
  id: `demographic_${q.id}`,
  section: "self-id",
  label: q.label,
  description: "",
  required: q.required,
  type: TYPES[q.type] ?? "unknown",
  options: q.answer_options.map((o) => ({ label: o.label, value: String(o.id) })),
});

/** Turns Greenhouse's job board API answer for one job (with questions) on a board into a posting. */
export function greenhousePosting(data: unknown, board: string): Result<JobPosting, ReadJobError> {
  const parsed = job.safeParse(data);
  if (!parsed.success) return err("unavailable");
  const j = parsed.data;
  const application = [...j.questions, ...(j.location_questions ?? [])].map((q) => fromQuestion(q, "application"));
  const eeo = withHispanic((j.compliance ?? []).flatMap((c) => c.questions).map((q) => fromQuestion(q, "self-id")));
  const demographic = (j.demographic_questions?.questions ?? []).map(fromDemographic);
  return ok({
    key: greenhouseKey(String(j.id)),
    ats: "greenhouse",
    url: j.absolute_url,
    // Company careers pages embed the form in a frame; the board's own page has it directly.
    formUrl: `https://job-boards.greenhouse.io/${encodeURIComponent(board)}/jobs/${j.id}`,
    title: j.title,
    company: j.company_name ?? "",
    location: j.location?.name ?? "",
    // The description comes HTML-escaped, so it is unescaped once before the tags are read.
    description: htmlToText(decodeEntities(j.content)),
    fields: [...application, ...eeo, ...demographic].filter((f) => f !== null),
  });
}
