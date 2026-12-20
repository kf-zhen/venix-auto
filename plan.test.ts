import { describe, expect, it } from "vitest";
import type { FormField, JobPosting } from "../jobs/posting";
import type { FieldAnswer, FieldValue } from "./answer";
import { fillPlan } from "./plan";
import type { Written } from "./write";

const field = (id: string, type: FormField["type"], options: string[] = []): FormField => ({
  id,
  section: "application",
  label: id,
  description: "",
  required: true,
  type,
  options: options.map((label, i) => ({ label, value: String(i) })),
});

const posting = (fields: FormField[]): JobPosting => ({
  key: "greenhouse-1",
  ats: "greenhouse",
  url: "https://job-boards.greenhouse.io/acme/jobs/1",
  formUrl: "https://job-boards.greenhouse.io/acme/jobs/1",
  title: "",
  company: "",
  location: "",
  description: "",
  fields,
});

const answered = (fieldId: string, value: FieldValue): FieldAnswer => ({
  fieldId,
  status: "answered",
  kind: "email",
  source: "resume",
  value,
  shown: "",
});
const left = (fieldId: string, reason: Extract<FieldAnswer, { status: "left" }>["reason"]): FieldAnswer => ({ fieldId, status: "left", kind: null, reason });

describe("planning the fill", () => {
  it("given answers from the profile and from the AI, then each becomes a step in form order, choices by the form's labels", () => {
    const p = posting([field("email", "text"), field("resume", "file"), field("why", "textarea"), field("stack", "multi-select", ["Rust", "Go"]), field("relocate", "single-select", ["Yes", "No"])]);
    const rules = [
      answered("email", { type: "text", text: "a@example.com" }),
      answered("resume", { type: "file", file: "resume" }),
      left("why", "unknown"),
      left("stack", "unknown"),
      answered("relocate", { type: "options", values: ["0"] }),
    ];
    const written: Written = {
      why: { status: "written", value: { type: "text", text: "Robots." }, shown: "Robots." },
      stack: { status: "written", value: { type: "options", values: ["0", "1"] }, shown: "Rust, Go" },
    };
    expect(fillPlan(p, rules, written).steps).toEqual([
      { fieldId: "email", type: "text", text: "a@example.com" },
      { fieldId: "resume", type: "upload", file: "resume" },
      { fieldId: "why", type: "text", text: "Robots." },
      { fieldId: "stack", type: "choose", labels: ["Rust", "Go"], multiple: true },
      { fieldId: "relocate", type: "choose", labels: ["Yes"], multiple: false },
    ]);
  });

  it("given questions left for the person, or not written, then they are skipped with the reason", () => {
    const p = posting([field("agree", "single-select", ["I agree"]), field("heard", "text"), field("github", "text"), field("why", "textarea")]);
    const rules = [left("agree", "needs-you"), left("heard", "unknown"), left("github", "missing"), left("why", "unknown")];
    const plan = fillPlan(p, rules, { heard: { status: "needs-you" } });
    expect(plan.steps).toEqual([]);
    expect(plan.skipped).toEqual([
      { fieldId: "agree", reason: "needs-you" },
      { fieldId: "heard", reason: "needs-you" },
      { fieldId: "github", reason: "missing" },
      { fieldId: "why", reason: "unknown" },
    ]);
  });

  it("given a choice whose value the form doesn't list, then it is skipped as no option fits, not filled with nothing", () => {
    const p = posting([field("stack", "multi-select", ["Rust"])]);
    const plan = fillPlan(p, [left("stack", "unknown")], { stack: { status: "written", value: { type: "options", values: ["9"] }, shown: "" } });
    expect(plan).toEqual({ steps: [], skipped: [{ fieldId: "stack", reason: "no-option" }] });
  });
});
