import type { FieldAnswer } from "../apply/answer";
import { fillPlan, type FillResult, type FillStep } from "../apply/plan";
import type { FillReport, SubmitRecord } from "../jobs/store";
import type { NotSubmitted, SubmitOutcome } from "../submit/flow";
import { fieldsToWrite, type Written } from "../apply/write";
import type { JobPosting, ReadJobError } from "../jobs/posting";
import { err, ok, type Result } from "../result";

/** What one profile's application needs done once the job is read, with the profile, its answers and its Chrome already chosen. */
export type ApplySteps = {
  ruleAnswers(posting: JobPosting): FieldAnswer[];
  /** What the AI wrote for this profile on this job before, if anything. */
  savedWritten(posting: JobPosting): Promise<Written | null>;
  /** Asks the AI for the answers the rules leave and saves them; throws when it fails. */
  write(posting: JobPosting, ruleAnswers: FieldAnswer[]): Promise<Written>;
  /** Fills the form in a new tab, which stays open; never submits. */
  fill(posting: JobPosting, steps: FillStep[]): AsyncIterable<FillResult>;
  saveReport(posting: JobPosting, report: FillReport): Promise<void>;
  /** Whether this profile's form for the job was sent before, or clicked with no confirmation seen. */
  submittedBefore(posting: JobPosting): Promise<SubmitRecord | null>;
  /** Sends the form the fill left in its tab (auto mode only); `onCode` is told when it waits for an emailed code. */
  submit(posting: JobPosting, onCode: () => void): Promise<SubmitOutcome>;
  saveSubmitted(posting: JobPosting, outcome: SubmitOutcome): Promise<void>;
};

export type PrepareSteps = Pick<ApplySteps, "ruleAnswers" | "savedWritten" | "write" | "submittedBefore">;
export type FinishSteps = Pick<ApplySteps, "fill" | "saveReport" | "submit" | "saveSubmitted">;

export type JobStage = "reading" | "writing" | "filling" | "submitting" | "code";

/** Review fills each form and leaves it open; auto also sends each form that is ready. */
export const BATCH_MODES = ["review", "auto"] as const;
export type BatchMode = (typeof BATCH_MODES)[number];

/** In auto mode, whether the form was sent: or why not, including a required field the fill didn't put in. */
export type SubmitResult = SubmitOutcome | { submitted: false; reason: NotSubmitted | "required-left"; detail: string; clicked: false };

/** Hears each stage as it starts. */
export type OnStage = (stage: JobStage) => void;

/** A job ready to fill for one profile: its answers from the rules and from the AI. */
export type Prepared = { posting: JobPosting; ruleAnswers: FieldAnswer[]; written: Written };

/** A filled form: how many fields went in, didn't, or were left for the person, and in auto mode whether it was sent. */
export type JobOutcome = {
  postingKey: string;
  title: string;
  company: string;
  filled: number;
  notFilled: number;
  leftForYou: number;
  submit?: SubmitResult;
  /** A sent form whose record couldn't be saved, and why: a later batch wouldn't know it was sent. */
  notRecorded?: string;
};

export type JobFailure =
  | { error: ReadJobError }
  | { error: "write-failed" | "fill-failed"; message: string }
  /** The profile sent this form before (or clicked Submit with no confirmation seen), at that time. */
  | { error: "applied-before"; at: string; confirmed: boolean };

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** The required questions whose last fill result isn't a filled one, by label. */
function requiredLeft(posting: JobPosting, results: Map<string, FillResult>): string[] {
  return posting.fields.filter((f) => f.required && results.get(f.id)?.status !== "filled").map((f) => f.label);
}

/**
 * Gets a read job ready to fill for one profile: skips it when the profile sent it before, then has the AI
 * write what the rules leave, reusing what it wrote before and skipping it when nothing is left for it.
 * A job stopped by then isn't written.
 */
export async function prepareJob(posting: JobPosting, steps: PrepareSteps, onStage: OnStage, stopped: () => boolean = () => false): Promise<Result<Prepared, JobFailure>> {
  const before = await steps.submittedBefore(posting);
  if (before) return err({ error: "applied-before", at: before.at, confirmed: before.submitted });
  const ruleAnswers = steps.ruleAnswers(posting);
  let written = await steps.savedWritten(posting);
  if (!written && fieldsToWrite(posting, ruleAnswers).length > 0) {
    if (stopped()) return err({ error: "write-failed", message: "Stopped before the AI was asked." });
    onStage("writing");
    try {
      written = await steps.write(posting, ruleAnswers);
    } catch (e) {
      return err({ error: "write-failed", message: message(e) });
    }
  }
  return ok({ posting, ruleAnswers, written: written ?? {} });
}

/** Fills the form and saves the report. In auto mode a form with every required question filled is then sent. */
export async function finishJob({ posting, ruleAnswers, written }: Prepared, steps: FinishSteps, onStage: OnStage, mode: BatchMode = "review"): Promise<Result<JobOutcome, JobFailure>> {
  onStage("filling");
  const plan = fillPlan(posting, ruleAnswers, written);
  const results = new Map<string, FillResult>();
  try {
    for await (const result of steps.fill(posting, plan.steps)) results.set(result.fieldId, result);
    await steps.saveReport(posting, { results: [...results.values()], skipped: plan.skipped });
  } catch (e) {
    return err({ error: "fill-failed", message: message(e) });
  }
  const notFilled = [...results.values()].filter((r) => r.status === "failed").length;
  const outcome: JobOutcome = {
    postingKey: posting.key,
    title: posting.title,
    company: posting.company,
    filled: results.size - notFilled,
    notFilled,
    leftForYou: plan.skipped.length,
  };
  if (mode === "review") return ok(outcome);

  const missing = requiredLeft(posting, results);
  if (missing.length) return ok({ ...outcome, submit: { submitted: false, reason: "required-left", detail: `Required and not filled: ${missing.join("; ")}`, clicked: false } });
  onStage("submitting");
  const sent = await steps.submit(posting, () => onStage("code"));
  // Kept when the form went, or may have (clicked, nothing recognisable after); not when it plainly still waits.
  if (sent.submitted || sent.reason === "unclear") {
    try {
      await steps.saveSubmitted(posting, sent);
    } catch (e) {
      return ok({ ...outcome, submit: sent, notRecorded: message(e) });
    }
  }
  return ok({ ...outcome, submit: sent });
}
