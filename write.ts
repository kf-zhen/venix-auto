import { generateText, Output, streamText, type LanguageModel } from "ai";
import { z } from "zod";
import type { FormField, JobPosting } from "../jobs/posting";
import { fieldKind } from "../jobs/kinds";
import type { FieldAnswer, FieldValue, LeftReason } from "./answer";

/** Which model writes, how hard it thinks, and the person's own prompt, sent word for word. */
export type Writer = {
  model: LanguageModel;
  effort?: "low" | "medium" | "high" | "xhigh" | "max";
  prompt: string;
};

/** An answer the AI wrote, or none that can go in the form: with the shortest draft when it never fit the box. */
export type WrittenAnswer =
  | { status: "written"; value: FieldValue; shown: string }
  | { status: "needs-you"; tooLong?: { draft: string; max: number } };

/** Written answers by field id. */
export type Written = Record<string, WrittenAnswer>;

/** The job analysis and cover letter (the prompt's two steps), and the answers, the cover letter field among them. */
export type WriteResult = { analysis: string; coverLetter: string; answers: Written };

/** What the model reads besides the job: the profile's resume as text, and today's date. */
export type WriteInput = { resume: string; today: Date };

export type WriteEvent =
  | ({ type: "partial" } & WriteResult)
  | ({ type: "done"; usage: { inputTokens: number; outputTokens: number } } & WriteResult);

/** The rules left these for the AI; the rest are answered, missing from the profile, the person's own call, or need their status abroad, which the resume doesn't hold. */
const FOR_AI: LeftReason[] = ["unknown", "no-option"];

/** The fields the AI writes: those the rules left for it, in a field it can write into. */
export function fieldsToWrite(posting: JobPosting, ruleAnswers: FieldAnswer[]): FormField[] {
  const left = new Set(ruleAnswers.filter((a) => a.status === "left" && FOR_AI.includes(a.reason)).map((a) => a.fieldId));
  return posting.fields.filter((f) => {
    if (!left.has(f.id)) return false;
    if (f.type === "text" || f.type === "textarea") return true;
    if (f.type === "single-select" || f.type === "multi-select") return optionLabels(f).length > 0;
    return f.type === "file" && fieldKind(f) === "cover-letter";
  });
}

const isCoverLetter = (f: FormField) => fieldKind(f) === "cover-letter";

const optionLabels = (f: FormField) => [...new Set(f.options.map((o) => o.label.trim()).filter(Boolean))];

/** The model's name for the i-th question; field ids may hold characters ("question_1[]") schemas don't allow. */
const keyOf = (i: number) => `q${i}`;

/**
 * The reply's shape: the prompt's Step 1, Step 2 only when the form takes a cover letter, then one answer per
 * question, a choice only one of the form's own options.
 */
function schemaFor(questions: FormField[], withCoverLetter: boolean) {
  return z.object({
    analysis: z.string().describe("Step 1, in its exact format"),
    ...(withCoverLetter ? { coverLetter: z.string().describe("Step 2, the cover letter") } : {}),
    answers: z
      .object(
        Object.fromEntries(
          questions.map((f, i) => {
            const labels = optionLabels(f) as [string, ...string[]];
            const answer = f.type === "single-select" ? z.enum(labels) : f.type === "multi-select" ? z.array(z.enum(labels)).min(1) : z.string();
            return [keyOf(i), answer];
          }),
        ),
      )
      .describe("The answer to each question, by its id"),
  });
}

const systemFor = (writer: Writer, resume: string) => `${writer.prompt.trim()}\n\nMy resume:\n<resume>\n${resume.trim()}\n</resume>`;

/** What kind of answer the field takes. */
const answerKind = (f: FormField) =>
  f.type === "single-select" ? "one option" : f.type === "multi-select" ? "one or more options" : f.type === "textarea" ? "text" : "short text";

function promptFor(posting: JobPosting, questions: FormField[], today: Date) {
  const list = questions.map((f, i) => ({
    id: keyOf(i),
    question: f.label,
    ...(f.description ? { helpText: f.description } : {}),
    required: f.required,
    answer: answerKind(f),
    ...(f.maxLength ? { maxLength: f.maxLength } : {}),
    ...(f.options.length ? { options: optionLabels(f) } : {}),
  }));
  return `Today is ${today.toISOString().slice(0, 10)}.

Job Description:
<job>
${JSON.stringify({ title: posting.title, company: posting.company, location: posting.location, description: posting.description }, null, 1)}
</job>

Questions from the application form:
<questions>
${JSON.stringify(list, null, 1)}
</questions>`;
}

/**
 * The model's value for one field, as an answer. While writing, undefined until it is usable; once
 * complete, a value that can't go in the form, or is longer than the box takes, means the person answers it.
 */
function toWritten(f: FormField, value: unknown, complete: boolean): WrittenAnswer | undefined {
  return usable(f, value, complete) ?? (complete ? { status: "needs-you" } : undefined);
}

function usable(f: FormField, value: unknown, complete: boolean): WrittenAnswer | undefined {
  if (value === null || value === undefined) return undefined;
  if (f.type === "single-select" || f.type === "multi-select") {
    const picked = (Array.isArray(value) ? value : [value]).filter((v): v is string => typeof v === "string");
    const options = picked.flatMap((label) => f.options.filter((o) => o.label.trim() === label).slice(0, 1));
    if (options.length === 0 || (complete && options.length !== picked.length)) return undefined;
    return { status: "written", value: { type: "options", values: options.map((o) => o.value) }, shown: options.map((o) => o.label.trim()).join(", ") };
  }
  if (typeof value !== "string" || !value.trim()) return undefined;
  const text = complete ? value.trim() : value;
  // The box would cut a longer answer off.
  if (complete && f.maxLength && text.length > f.maxLength) return undefined;
  return { status: "written", value: { type: "text", text }, shown: text };
}

function toResult(fields: FormField[], questions: FormField[], output: unknown, complete: boolean): WriteResult {
  const o = output && typeof output === "object" ? (output as Record<string, unknown>) : {};
  const answers = o.answers && typeof o.answers === "object" ? (o.answers as Record<string, unknown>) : {};
  const valueOf = (f: FormField) => (isCoverLetter(f) ? o.coverLetter : answers[keyOf(questions.indexOf(f))]);
  const text = (v: unknown) => (typeof v === "string" ? (complete ? v.trim() : v) : "");
  return {
    analysis: text(o.analysis),
    coverLetter: text(o.coverLetter),
    answers: Object.fromEntries(
      fields.flatMap((f) => {
        const written = toWritten(f, valueOf(f), complete);
        return written ? [[f.id, written]] : [];
      }),
    ),
  };
}

/**
 * Writes the job analysis, the cover letter and the answers the rules left, in one streamed call with the
 * person's own prompt, yielding what is written so far, then the checked result. Throws when the model fails
 * or its reply doesn't fit the form.
 */
export async function* writeAnswers(
  posting: JobPosting,
  ruleAnswers: FieldAnswer[],
  { resume, today }: WriteInput,
  writer: Writer,
  signal?: AbortSignal,
): AsyncGenerator<WriteEvent> {
  const fields = fieldsToWrite(posting, ruleAnswers);
  const questions = fields.filter((f) => !isCoverLetter(f));
  let failure: unknown;
  const result = streamText({
    model: writer.model,
    output: Output.object({ schema: schemaFor(questions, fields.some(isCoverLetter)) }),
    maxOutputTokens: 16000,
    abortSignal: signal,
    providerOptions: writer.effort ? { anthropic: { effort: writer.effort } } : undefined,
    system: systemFor(writer, resume),
    prompt: promptFor(posting, questions, today),
    onError: ({ error }) => {
      failure = error;
    },
  });
  for await (const partial of result.partialOutputStream) yield { type: "partial", ...toResult(fields, questions, partial, false) };
  if (failure) throw failure;
  const output = await result.output;
  const usage = await result.totalUsage;
  const done = toResult(fields, questions, output, true);
  const tokens = { inputTokens: usage.inputTokens ?? 0, outputTokens: usage.outputTokens ?? 0 };
  // Only the answers too long for their box are written again, each on its own; the rest stand.
  const answers = (output as { answers?: Record<string, unknown> } | undefined)?.answers ?? {};
  await Promise.all(
    questions.map(async (f, i) => {
      const draft = answers[keyOf(i)];
      if (!f.maxLength || typeof draft !== "string" || draft.trim().length <= f.maxLength) return;
      done.answers[f.id] = await shorten(f, draft.trim(), f.maxLength, writer, tokens, signal);
    }),
  );
  yield { type: "done", ...done, usage: tokens };
}

const SHORTEN_TRIES = 3;

/**
 * Asks the model for a shorter answer to one question, sending only the question, the draft and the limit, up
 * to three times, each from the last try. When none fits, or a call fails, the person answers it, shown the
 * shortest draft.
 */
async function shorten(
  f: FormField,
  draft: string,
  max: number,
  writer: Writer,
  tokens: { inputTokens: number; outputTokens: number },
  signal?: AbortSignal,
): Promise<WrittenAnswer> {
  let latest = draft;
  let shortest = draft;
  for (let i = 0; i < SHORTEN_TRIES; i++) {
    let reply;
    try {
      reply = await generateText({
        model: writer.model,
        maxOutputTokens: 4000,
        abortSignal: signal,
        // Shortening is simple; a writer set up with an effort takes the lowest one.
        providerOptions: writer.effort ? { anthropic: { effort: "low" } } : undefined,
        prompt: shortenPrompt(f.label, latest, max),
      });
    } catch {
      // A failed call leaves this answer to the person; the rest of the write stands.
      break;
    }
    const { text, usage } = reply;
    tokens.inputTokens += usage.inputTokens ?? 0;
    tokens.outputTokens += usage.outputTokens ?? 0;
    const shorter = text.replace(/^\s*<answer>|<\/answer>\s*$/g, "").trim();
    if (!shorter) continue;
    if (shorter.length <= max) return { status: "written", value: { type: "text", text: shorter }, shown: shorter };
    latest = shorter;
    if (shorter.length < shortest.length) shortest = shorter;
  }
  return { status: "needs-you", tooLong: { draft: shortest, max } };
}

const shortenPrompt = (question: string, answer: string, max: number) =>
  `This answer to a job application question is ${answer.length} characters, but the form's box takes at most ${max}. \
Rewrite it in ${max} characters or fewer, counting spaces. Keep what it says and how it says it, cut what matters \
least, and add nothing new. Reply with only the rewritten answer.

Question: ${question}

<answer>
${answer}
</answer>`;
