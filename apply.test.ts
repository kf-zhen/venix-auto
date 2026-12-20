import { describe, expect, it, vi } from "vitest";
import type { FieldAnswer } from "../apply/answer";
import type { FillResult, FillStep } from "../apply/plan";
import type { Written } from "../apply/write";
import type { FormField, JobPosting } from "../jobs/posting";
import { err, ok } from "../result";
import type { SubmitOutcome } from "../submit/flow";
import type { SubmitRecord } from "../jobs/store";
import { finishJob, prepareJob, type ApplySteps, type BatchMode, type JobStage, type OnStage } from "./apply";

const field = (id: string): FormField => ({ id, section: "application", label: id, description: "", required: true, type: "text", options: [] });

const posting: JobPosting = {
  key: "greenhouse-1",
  ats: "greenhouse",
  url: "https://job-boards.greenhouse.io/acme/jobs/1",
  formUrl: "https://job-boards.greenhouse.io/acme/jobs/1",
  title: "Engineer",
  company: "Acme",
  location: "",
  description: "",
  fields: [field("email"), field("why"), field("consent")],
};

const email: FieldAnswer = { fieldId: "email", status: "answered", kind: "email", source: "resume", value: { type: "text", text: "a@b.c" }, shown: "a@b.c" };
const why: FieldAnswer = { fieldId: "why", status: "left", kind: null, reason: "unknown" };
const consent: FieldAnswer = { fieldId: "consent", status: "left", kind: "consent", reason: "needs-you" };
const written: Written = { why: { status: "written", value: { type: "text", text: "Because" }, shown: "Because" } };

const filled = (step: FillStep): FillResult => ({ fieldId: step.fieldId, label: step.fieldId, status: "filled", shown: "x" });

let planned: FillStep[] = [];

function steps(overrides: Partial<ApplySteps> = {}) {
  planned = [];
  const s = {
    ruleAnswers: vi.fn(() => [email, why, consent]),
    savedWritten: vi.fn(async (): Promise<Written | null> => null),
    write: vi.fn(async () => written),
    fill: vi.fn(async function* (_p: JobPosting, plan: FillStep[]) {
      planned = plan;
      for (const step of plan) yield filled(step);
    }),
    saveReport: vi.fn(async () => {}),
    submittedBefore: vi.fn(async (): Promise<SubmitRecord | null> => null),
    submit: vi.fn(async (): Promise<SubmitOutcome> => ({ submitted: true, confirmation: "Thank you for applying." })),
    saveSubmitted: vi.fn(async () => {}),
    ...overrides,
  };
  return s;
}

/** Gets the read job ready, then fills it, as the runner does. */
async function applyToJob(job: JobPosting, s: ApplySteps, onStage: OnStage, mode: BatchMode = "review") {
  const prepared = await prepareJob(job, s, onStage);
  return prepared.ok ? finishJob(prepared.value, s, onStage, mode) : prepared;
}

describe("Applying to one job in a batch", () => {
  it("given a new job, then the AI writes what the profile leaves, and the form is filled with both", async () => {
    const s = steps();
    const stages: JobStage[] = [];
    const result = await applyToJob(posting, s, (stage) => stages.push(stage));
    expect(stages).toEqual(["writing", "filling"]);
    expect(planned.map((step) => step.fieldId)).toEqual(["email", "why"]);
    expect(s.saveReport).toHaveBeenCalledOnce();
    expect(result).toEqual(ok({ postingKey: "greenhouse-1", title: "Engineer", company: "Acme", filled: 2, notFilled: 0, leftForYou: 1 }));
  });

  it("given answers the AI already wrote for this profile, then they are reused without asking the AI again", async () => {
    const s = steps({ savedWritten: vi.fn(async () => written) });
    const result = await applyToJob(posting, s, () => {});
    expect(s.write).not.toHaveBeenCalled();
    expect(result.ok && result.value.filled).toBe(2);
  });

  it("given the job stopped before the AI is asked, then it isn't asked", async () => {
    const s = steps();
    await prepareJob(posting, s, () => {}, () => true);
    expect(s.write).not.toHaveBeenCalled();
  });

  it("given a form the profile answers on its own, then the AI isn't asked", async () => {
    const s = steps({ ruleAnswers: vi.fn(() => [email, consent]) });
    await applyToJob(posting, s, () => {});
    expect(s.write).not.toHaveBeenCalled();
    expect(s.fill).toHaveBeenCalledOnce();
  });

  it("given a field that doesn't fill, then it counts as not filled", async () => {
    const s = steps({
      fill: vi.fn(async function* (_p: JobPosting, plan: FillStep[]) {
        for (const step of plan) yield step.fieldId === "why" ? { ...filled(step), status: "failed" as const, problem: "gone" } : filled(step);
      }),
    });
    const result = await applyToJob(posting, s, () => {});
    expect(result.ok && [result.value.filled, result.value.notFilled]).toEqual([1, 1]);
  });

  it("given the AI or the fill failing, then the job fails with what went wrong", async () => {
    const writeFails = steps({ write: vi.fn(async () => Promise.reject(new Error("overloaded"))) });
    expect(await applyToJob(posting, writeFails, () => {})).toEqual(err({ error: "write-failed", message: "overloaded" }));
    expect(writeFails.fill).not.toHaveBeenCalled();

    const fillFails = steps({
      fill: vi.fn(async function* () {
        yield* [];
        throw new Error("Chrome closed");
      }),
    });
    expect(await applyToJob(posting, fillFails, () => {})).toEqual(err({ error: "fill-failed", message: "Chrome closed" }));
  });

  it("given the form asks for an emailed code while it is sent, then the stage says it waits for the code", async () => {
    const agreed: FieldAnswer = { fieldId: "consent", status: "answered", kind: "consent", source: "fixed", value: { type: "text", text: "Yes" }, shown: "Yes" };
    const submit = vi.fn(async (_posting: JobPosting, onCode: () => void): Promise<SubmitOutcome> => {
      onCode();
      return { submitted: true, confirmation: "Thanks", emailedCode: true };
    });
    const stages: JobStage[] = [];
    await applyToJob(posting, steps({ ruleAnswers: vi.fn(() => [email, why, agreed]), submit }), (stage) => stages.push(stage), "auto");
    expect(stages.slice(-2)).toEqual(["submitting", "code"]);
  });

  it("given review mode, then the filled form is never submitted", async () => {
    const s = steps();
    const result = await applyToJob(posting, s, () => {}, "review");
    expect(s.submit).not.toHaveBeenCalled();
    expect(result.ok && result.value.submit).toBeUndefined();
  });

  it("given auto mode and every required field filled, then the form is submitted and what happened is saved", async () => {
    const agreed: FieldAnswer = { fieldId: "consent", status: "answered", kind: "consent", source: "fixed", value: { type: "text", text: "Yes" }, shown: "Yes" };
    const s = steps({ ruleAnswers: vi.fn(() => [email, why, agreed]) });
    const stages: JobStage[] = [];
    const result = await applyToJob(posting, s, (stage) => stages.push(stage), "auto");
    expect(stages.at(-1)).toBe("submitting");
    expect(result.ok && result.value.submit).toEqual({ submitted: true, confirmation: "Thank you for applying." });
    expect(s.saveSubmitted).toHaveBeenCalledWith(posting, { submitted: true, confirmation: "Thank you for applying." });
  });

  it("given auto mode and a required field left or not filled, then the form isn't submitted and is left for you", async () => {
    const s = steps();
    const result = await applyToJob(posting, s, () => {}, "auto");
    expect(s.submit).not.toHaveBeenCalled();
    expect(result.ok && result.value.submit).toMatchObject({ submitted: false, reason: "required-left", clicked: false });
    expect(s.saveSubmitted).not.toHaveBeenCalled();
  });

  it("given auto mode and an optional field left, then the form is still submitted", async () => {
    const optional: JobPosting = { ...posting, fields: [field("email"), field("why"), { ...field("consent"), required: false }] };
    const result = await applyToJob(optional, steps(), () => {}, "auto");
    expect(result.ok && result.value.submit?.submitted).toBe(true);
  });

  it("given a submit that was clicked but not confirmed, then it is saved too, so the job is never sent twice by itself", async () => {
    const unclear: SubmitOutcome = { submitted: false, reason: "unclear", detail: "?", clicked: true };
    const s = steps({ submit: vi.fn(async () => unclear) });
    await applyToJob({ ...posting, fields: [field("email"), field("why")] }, s, () => {}, "auto");
    expect(s.saveSubmitted).toHaveBeenCalledWith(expect.anything(), unclear);
  });

  it("given a form left asking for a code, showing errors or a captcha, then nothing is saved, so the job can be applied again", async () => {
    const noCode: SubmitOutcome = { submitted: false, reason: "no-code", detail: "", clicked: true };
    const s = steps({ submit: vi.fn(async () => noCode) });
    await applyToJob({ ...posting, fields: [field("email"), field("why")] }, s, () => {}, "auto");
    expect(s.saveSubmitted).not.toHaveBeenCalled();
  });

  it("given the record of a sent form can't be saved, then the job still shows as submitted, saying it wasn't recorded", async () => {
    const s = steps({ saveSubmitted: vi.fn(async () => Promise.reject(new Error("disk full"))) });
    const result = await applyToJob({ ...posting, fields: [field("email"), field("why")] }, s, () => {}, "auto");
    expect(result.ok && result.value.submit?.submitted).toBe(true);
    expect(result.ok && result.value.notRecorded).toContain("disk full");
  });

  it("given a job this profile already submitted, then it is skipped in either mode before anything is written or filled", async () => {
    const before: SubmitRecord = { postingKey: "greenhouse-1", profileId: "ann", at: "2026-12-19T10:00:00.000Z", submitted: true, detail: "" };
    for (const mode of ["review", "auto"] as const) {
      const s = steps({ submittedBefore: vi.fn(async () => before) });
      expect(await applyToJob(posting, s, () => {}, mode)).toEqual(err({ error: "applied-before", at: before.at, confirmed: true }));
      expect(s.write).not.toHaveBeenCalled();
      expect(s.fill).not.toHaveBeenCalled();
    }
  });
});
