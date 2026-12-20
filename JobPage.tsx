import { useMutation, useQuery } from "@tanstack/react-query";
import { useEffect, useMemo } from "react";
import { Link, useSearchParams } from "react-router";
import type { Answers } from "../../core/answers/answers";
import { answerFields, type AnswerSource, type FieldAnswer, type LeftReason } from "../../core/apply/answer";
import type { FieldType, FormField, FormSection, JobPosting, ReadJobError } from "../../core/jobs/posting";
import { fullName } from "../../core/profiles/details";
import type { Profile } from "../../core/profiles/profile";
import { useCommonAnswers } from "@/answers";
import { useWrittenAnswers } from "@/written";
import { useFillForm } from "@/fill";
import type { FillResult } from "../../core/apply/plan";
import type { WrittenAnswer } from "../../core/apply/write";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { api } from "@/api";

const ERRORS: Record<ReadJobError, string> = {
  "not-supported": "PingPong can't read jobs from this site yet. Greenhouse job links work.",
  "not-found": "This job wasn't found. It may be closed.",
  unavailable: "Greenhouse couldn't be reached. Try again in a moment.",
};

const TYPES: Record<FieldType, string> = {
  text: "Short text",
  textarea: "Long text",
  file: "File",
  "single-select": "One choice",
  "multi-select": "Several choices",
  unknown: "Unknown type",
};

const SOURCES: Record<AnswerSource, string> = {
  resume: "Resume",
  private: "Private details",
  profile: "Profile's own answer",
  common: "Common answers",
  fixed: "Standing answer",
};

const LEFT: Record<LeftReason, string> = {
  unknown: "Left for the AI to write",
  missing: "Not on the profile",
  "no-option": "No option fits the profile's answer",
  "depends-on-country": "Depends on the job's country",
  "wrong-type": "Can't go in this kind of field",
  "needs-you": "Left for you",
};

const SECTIONS: Record<FormSection, string> = {
  application: "Application",
  "self-id": "Voluntary self-identification",
};

/** One job for one profile, opened from its row on the Apply page: its answers, writing and fill report. */
export function JobPage() {
  const [params] = useSearchParams();
  const url = params.get("url")?.trim() ?? "";
  const profileId = params.get("profile");
  const profiles = useQuery({
    queryKey: ["profiles"],
    queryFn: async () => (await api.profiles.$get()).json(),
  });
  const common = useCommonAnswers();
  const profile = profiles.data?.find((p) => p.id === profileId);
  const read = useMutation({
    mutationFn: async (jobUrl: string): Promise<JobPosting> => {
      const res = await api.jobs.read.$post({ json: { url: jobUrl } }).catch(() => {
        throw new Error("PingPong's server couldn't be reached. Is it running?");
      });
      const body = await res.json().catch(() => null);
      if (body && "title" in body) return body;
      const error = body && "error" in body ? body.error : null;
      throw new Error(typeof error === "string" && error in ERRORS ? ERRORS[error as ReadJobError] : ERRORS.unavailable);
    },
  });

  const readJob = read.mutate;
  useEffect(() => {
    if (url) readJob(url);
  }, [url, readJob]);

  return (
    <section className="space-y-8">
      <Link to="/apply" className="text-sm text-muted-foreground hover:underline">
        ← Apply
      </Link>
      {!url && <p className="text-muted-foreground">No job was chosen. Open one from its row on the Apply page.</p>}
      {profiles.data && profileId && !profile && <p className="text-muted-foreground">This job's profile no longer exists.</p>}
      {read.isPending && <p className="text-muted-foreground">Reading the job…</p>}
      {read.error && (
        <p role="alert" className="text-sm text-destructive">
          {read.error.message}
        </p>
      )}
      {read.data && read.variables && (
        <Posting posting={read.data} readFrom={read.variables} profile={profile} common={common.data} />
      )}
    </section>
  );
}

function Posting(props: { posting: JobPosting; readFrom: string; profile?: Profile; common?: Answers }) {
  const { posting, readFrom, profile, common } = props;
  const answers = useMemo(() => {
    if (!profile || !common) return null;
    const list = answerFields(posting, { profile, common, today: new Date() });
    return new Map(list.map((a) => [a.fieldId, a]));
  }, [posting, profile, common]);
  const written = useWrittenAnswers(posting.key, profile?.id);
  const filling = useFillForm(posting.key, profile?.id);
  const fromProfile = answers ? [...answers.values()].filter((a) => a.status === "answered").length : 0;
  // Only questions the rules still leave show the AI's answer, so only those count.
  const byAi = answers
    ? [...answers.values()].filter((a) => a.status === "left" && written.answers?.[a.fieldId]?.status === "written").length
    : 0;
  const sections = (Object.keys(SECTIONS) as FormSection[])
    .map((section) => ({ section, fields: posting.fields.filter((f) => f.section === section) }))
    .filter((s) => s.fields.length > 0);
  return (
    <article className="space-y-6">
      <header className="space-y-1">
        <h1 className="text-2xl font-semibold">{posting.title}</h1>
        <p className="text-muted-foreground">{[posting.company, posting.location].filter(Boolean).join(" · ")}</p>
        <a href={posting.url} target="_blank" rel="noreferrer" className="text-sm hover:underline">
          Open the posting ↗
        </a>
      </header>
      {answers && profile && (
        <div className="space-y-2 rounded-md border p-4">
          <p role="status" className="text-sm">
            {fromProfile + byAi} of {posting.fields.length} questions answered: {fromProfile} from{" "}
            {fullName(profile.details.personal)}'s profile{written.answers ? `, ${byAi} written by AI` : ""}.
          </p>
          <div className="flex flex-wrap items-center gap-2">
            {written.writing ? (
              <>
                <Button disabled>Writing…</Button>
                <Button variant="outline" onClick={written.cancel}>
                  Cancel
                </Button>
              </>
            ) : (
              <Button onClick={() => written.write(readFrom)}>
                {written.writtenAt ? "Write again" : "Write the rest with AI"}
              </Button>
            )}
            {written.writtenAt && (
              <span className="text-sm text-muted-foreground">Written {new Date(written.writtenAt).toLocaleString()}</span>
            )}
          </div>
          {written.error && (
            <p role="alert" className="text-sm text-destructive">
              {written.error.message}
            </p>
          )}
          {written.analysis && (
            <section aria-label="Job analysis" className="rounded-md bg-muted/50 p-3">
              <h3 className="mb-1 text-sm font-medium">Job analysis</h3>
              <p className="whitespace-pre-line text-sm">{written.analysis}</p>
            </section>
          )}
          {written.coverLetter && (
            <details aria-label="Cover letter" className="rounded-md bg-muted/50 p-3">
              <summary className="cursor-pointer text-sm font-medium">Cover letter</summary>
              <p className="mt-2 whitespace-pre-line text-sm">{written.coverLetter}</p>
            </details>
          )}
        </div>
      )}
      {answers && profile && <FillPanel filling={filling} disabled={written.writing} onFill={() => filling.fill(readFrom)} />}
      {posting.description && (
        <details className="rounded-md border p-4">
          <summary className="cursor-pointer font-medium">Job description</summary>
          <p className="mt-3 whitespace-pre-line text-sm">{posting.description}</p>
        </details>
      )}
      {sections.map(({ section, fields }) => (
        <section key={section} aria-label={SECTIONS[section]} className="space-y-3">
          <h3 className="font-semibold">
            {SECTIONS[section]} <span className="font-normal text-muted-foreground">({fields.length} questions)</span>
          </h3>
          <ol className="space-y-3">
            {fields.map((field) => (
              <Question
                key={field.id}
                field={field}
                answer={answers?.get(field.id)}
                written={written.answers?.[field.id]}
                filled={filling.results.get(field.id)}
              />
            ))}
          </ol>
        </section>
      ))}
    </article>
  );
}

function Question(props: { field: FormField; answer?: FieldAnswer; written?: WrittenAnswer; filled?: FillResult }) {
  const { field, answer, written, filled } = props;
  return (
    <li className="space-y-1 rounded-md border p-3" aria-label={field.label}>
      <div className="flex flex-wrap items-baseline gap-2">
        <span className="font-medium">
          {field.label}
          {field.required && <span className="text-destructive" title="Required"> *</span>}
        </span>
        <Badge variant="secondary">{TYPES[field.type]}</Badge>
      </div>
      {field.description && <p className="whitespace-pre-line text-sm text-muted-foreground">{field.description}</p>}
      {field.options.length > 0 && (
        <ul className="flex flex-wrap gap-1">
          {field.options.map((o) => (
            <li key={o.value}>
              <Badge variant="outline">{o.label}</Badge>
            </li>
          ))}
        </ul>
      )}
      {answer && <AnswerLine answer={answer} written={written} />}
      {filled && <FilledLine result={filled} />}
    </li>
  );
}

function AnswerLine({ answer, written }: { answer: FieldAnswer; written?: WrittenAnswer }) {
  if (answer.status === "left" && written?.status === "written")
    return (
      <p className="whitespace-pre-line text-sm">
        <span className="text-emerald-700 dark:text-emerald-400">✓</span> <span className="font-medium">{written.shown}</span>{" "}
        <span className="text-muted-foreground">· Written by AI</span>
      </p>
    );
  if (answer.status === "left" && written?.status === "needs-you" && written.tooLong)
    return (
      <div className="space-y-1 text-sm">
        <p className="text-amber-700 dark:text-amber-400">
          Needs you: the AI's answer is too long for this box ({written.tooLong.draft.length} of {written.tooLong.max} characters)
        </p>
        <p className="whitespace-pre-line text-muted-foreground">{written.tooLong.draft}</p>
      </div>
    );
  if (answer.status === "left" && written?.status === "needs-you")
    return <p className="text-sm text-amber-700 dark:text-amber-400">Needs you: the profile doesn't say</p>;
  if (answer.status === "left")
    return <p className="text-sm text-amber-700 dark:text-amber-400">{LEFT[answer.reason]}</p>;
  return (
    <p className="text-sm">
      <span className="text-emerald-700 dark:text-emerald-400">✓</span> <span className="font-medium">{answer.shown}</span>{" "}
      <span className="text-muted-foreground">· {SOURCES[answer.source]}</span>
    </p>
  );
}

function FilledLine({ result }: { result: FillResult }) {
  if (result.status === "filled")
    return <p className="text-xs text-muted-foreground">In the form: {result.shown}</p>;
  return <p className="text-xs text-destructive">Not filled: {result.problem}</p>;
}

function FillPanel({ filling, disabled, onFill }: { filling: ReturnType<typeof useFillForm>; disabled: boolean; onFill: () => void }) {
  const results = [...filling.results.values()];
  const failed = results.filter((r) => r.status === "failed");
  return (
    <div className="space-y-2 rounded-md border p-4">
      <div className="flex flex-wrap items-center gap-2">
        <Button onClick={onFill} disabled={disabled || filling.filling}>
          {filling.filling ? `Filling… ${results.length}` : filling.report ? "Fill again in Chrome" : "Fill in Chrome"}
        </Button>
        {filling.report && (
          <span className="text-sm text-muted-foreground">Filled {new Date(filling.report.filledAt).toLocaleString()}</span>
        )}
      </div>
      {filling.report && (
        <div role="status" aria-label="Fill report" className="space-y-1 text-sm">
          <p>
            {results.length - failed.length} filled, {failed.length} not filled, {filling.report.skipped.length} left for you.
            Check the form in Chrome and submit it yourself.
          </p>
          {failed.length > 0 && (
            <ul className="list-inside list-disc text-destructive">
              {failed.map((r) => (
                <li key={r.fieldId}>
                  {r.label}: {r.problem}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      {filling.error && (
        <p role="alert" className="text-sm text-destructive">
          {filling.error.message}
        </p>
      )}
    </div>
  );
}
