import type { JobPosting } from "../jobs/posting";
import type { FieldAnswer, FieldValue, LeftReason } from "./answer";
import type { Written } from "./write";

/** One thing to do in the form. Choices are named by the form's option labels, as the page shows them. */
export type FillStep =
  | { fieldId: string; type: "text"; text: string }
  | { fieldId: string; type: "choose"; labels: string[]; multiple: boolean }
  | { fieldId: string; type: "upload"; file: "resume" };

/** What filling needs besides the answers. */
export type FillFiles = {
  /** The profile's resume, uploaded under its own file name; null when there is none. */
  resume: { path: string; fileName: string } | null;
  /** For the phone's country code. */
  country: string;
};

/** How one field came out after filling: what it reads back as, or what went wrong. */
export type FillResult = { fieldId: string; label: string; status: "filled" | "failed"; shown: string; problem?: string };

/** A question not filled, and why: the rules' reason, or "needs-you" when the AI left it too. */
export type SkippedField = { fieldId: string; reason: LeftReason };

export type FillPlan = { steps: FillStep[]; skipped: SkippedField[] };

/** What to fill, in form order: the profile's answers, then the AI's for what the profile left. */
export function fillPlan(posting: JobPosting, ruleAnswers: FieldAnswer[], written: Written = {}): FillPlan {
  const byField = new Map(ruleAnswers.map((a) => [a.fieldId, a]));
  const steps: FillStep[] = [];
  const skipped: SkippedField[] = [];
  for (const field of posting.fields) {
    const rule = byField.get(field.id);
    if (!rule) continue;
    const ai = written[field.id];
    const value: FieldValue | null =
      rule.status === "answered" ? rule.value : ai?.status === "written" ? ai.value : null;
    if (!value) {
      skipped.push({ fieldId: field.id, reason: rule.status === "left" && ai?.status !== "needs-you" ? rule.reason : "needs-you" });
      continue;
    }
    if (value.type === "text") steps.push({ fieldId: field.id, type: "text", text: value.text });
    else if (value.type === "file") steps.push({ fieldId: field.id, type: "upload", file: value.file });
    else {
      const labels = value.values.flatMap((v) => field.options.filter((o) => o.value === v).map((o) => o.label.trim()).slice(0, 1));
      if (labels.length === 0) skipped.push({ fieldId: field.id, reason: "no-option" });
      else steps.push({ fieldId: field.id, type: "choose", labels, multiple: field.type === "multi-select" });
    }
  }
  return { steps, skipped };
}
