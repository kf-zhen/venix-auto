import { useMutation, useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Link } from "react-router";
import type { SubmitResult } from "../../core/batch/apply";
import { canStop, type BatchItem, type BatchMode, type BatchStatus } from "../../core/batch/runner";
import type { CleanedUrls } from "../../core/batch/urls";
import type { ReadJobError } from "../../core/jobs/posting";
import { fullName } from "../../core/profiles/details";
import type { Profile } from "../../core/profiles/profile";
import { useBatchItems } from "@/batch";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { api } from "@/api";

const STATUS: Record<BatchStatus, string> = {
  waiting: "Waiting",
  ready: "Ready to fill",
  reading: "Reading the job…",
  writing: "AI writing…",
  filling: "Filling in Chrome…",
  submitting: "Submitting…",
  code: "Waiting for the emailed code…",
  filled: "Filled",
  submitted: "Submitted",
  skipped: "Skipped",
  failed: "Failed",
  stopped: "Stopped",
};

/** Why auto mode didn't send a form, and what the person does about it. */
const NOT_SENT: Record<Exclude<SubmitResult, { submitted: true }>["reason"], (detail: string) => string> = {
  "required-left": (d) => `Not submitted: required questions aren't filled (${d.replace(/^Required and not filled: /, "")}). Finish them in the tab and submit.`,
  "no-button": () => "Not submitted: the Submit button wasn't found. Check the tab and submit it yourself.",
  captcha: () => "Not submitted: a CAPTCHA appeared. Solve it in the tab and submit.",
  "form-errors": (d) => `Not submitted: the form showed errors (${d}). Fix them in the tab and submit.`,
  "no-code": () => "Not submitted: no security code email came. Enter the code in the tab and submit.",
  "code-rejected": (d) => `Not submitted: the emailed code didn't work (${d}). Enter it in the tab and submit.`,
  "mail-unavailable": (d) => `Not submitted: Gmail couldn't be read (${d}). Enter the code in the tab and submit.`,
  unclear: (d) => `Submit was clicked, but no confirmation was seen (${d}). Check the tab before applying again.`,
};

const READ_ERRORS: Record<ReadJobError, string> = {
  "not-supported": "PingPong can't apply through this site yet.",
  "not-found": "The job wasn't found. It may be closed.",
  unavailable: "Greenhouse couldn't be reached.",
};

const ACTIVE: BatchStatus[] = ["reading", "writing", "filling", "submitting", "code"];

const unreachable = () => {
  throw new Error("PingPong's server couldn't be reached. Is it running?");
};

export function ApplyPage() {
  const profiles = useQuery({
    queryKey: ["profiles"],
    queryFn: async () => (await api.profiles.$get()).json(),
  });
  const items = useBatchItems();
  return (
    <section className="space-y-8">
      <Link to="/" className="text-sm text-muted-foreground hover:underline">
        ← Profiles
      </Link>
      <h1 className="text-2xl font-semibold">Apply</h1>
      {profiles.data && <NewBatch profiles={profiles.data} />}
      {items && items.length > 0 && <Queue items={items} profiles={profiles.data ?? []} />}
    </section>
  );
}

function NewBatch({ profiles }: { profiles: Profile[] }) {
  const [text, setText] = useState("");
  const [removed, setRemoved] = useState<Set<string>>(new Set());
  const [chosen, setChosen] = useState<Set<string>>(() => new Set(profiles.slice(0, 1).map((p) => p.id)));
  const [mode, setMode] = useState<BatchMode>("review");
  const clean = useMutation({
    mutationFn: async (pasted: string): Promise<CleanedUrls> => {
      const res = await api.batch.clean.$post({ json: { text: pasted } }).catch(unreachable);
      if (!res.ok) throw new Error("The links couldn't be checked.");
      return res.json();
    },
    onSuccess: () => setRemoved(new Set()),
  });
  const jobs = clean.data?.jobs.filter((j) => !removed.has(j.key)) ?? [];
  const start = useMutation({
    mutationFn: async () => {
      const res = await api.batch.$post({ json: { urls: jobs.map((j) => j.url), profileIds: [...chosen], mode } }).catch(unreachable);
      if (!res.ok) throw new Error("The jobs couldn't be started.");
    },
    onSuccess: () => {
      setText("");
      clean.reset();
    },
  });
  const count = jobs.length * chosen.size;

  if (profiles.length === 0) return <p className="text-muted-foreground">Create a profile first.</p>;
  return (
    <div className="space-y-6">
      <form
        className="space-y-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (text.trim()) clean.mutate(text);
        }}
      >
        <Label htmlFor="batch-links">Job links</Label>
        <Textarea
          id="batch-links"
          rows={6}
          placeholder="Paste job links: one per line, or mixed in with other text."
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            // What was checked no longer matches the text.
            clean.reset();
          }}
        />
        <Button type="submit" variant="outline" disabled={!text.trim() || clean.isPending}>
          {clean.isPending ? "Checking…" : "Check links"}
        </Button>
        {clean.error && (
          <p role="alert" className="text-sm text-destructive">
            {clean.error.message}
          </p>
        )}
      </form>

      {clean.data && (
        <div className="space-y-4 rounded-md border p-4">
          <section aria-label="Jobs to apply to" className="space-y-2">
            <h2 className="font-semibold">Jobs to apply to ({jobs.length})</h2>
            {jobs.length === 0 ? (
              <p className="text-sm text-muted-foreground">No Greenhouse job links found.</p>
            ) : (
              <ol className="space-y-1">
                {jobs.map((j) => (
                  <li key={j.key} className="flex items-center justify-between gap-2 text-sm">
                    <span className="truncate">{j.url}</span>
                    <Button variant="ghost" size="sm" onClick={() => setRemoved((r) => new Set(r).add(j.key))}>
                      Remove
                    </Button>
                  </li>
                ))}
              </ol>
            )}
          </section>
          <SetAside one="duplicate dropped" many="duplicates dropped" note="Links to a job already in the list." urls={clean.data.duplicates.map((d) => d.url)} />
          <SetAside
            one="link not accepted"
            many="links not accepted"
            note="PingPong applies only through Greenhouse job links for now."
            urls={clean.data.rejected.map((r) => r.url)}
          />

          <fieldset className="space-y-2">
            <legend className="font-semibold">Profiles</legend>
            {profiles.map((p) => (
              <div key={p.id} className="flex items-center gap-2">
                <Checkbox
                  id={`batch-profile-${p.id}`}
                  checked={chosen.has(p.id)}
                  onCheckedChange={(on) =>
                    setChosen((c) => {
                      const next = new Set(c);
                      if (on) next.add(p.id);
                      else next.delete(p.id);
                      return next;
                    })
                  }
                />
                <Label htmlFor={`batch-profile-${p.id}`}>{fullName(p.details.personal)}</Label>
              </div>
            ))}
          </fieldset>

          <fieldset className="space-y-2">
            <legend className="font-semibold">Mode</legend>
            <label className="flex items-start gap-2 text-sm">
              <input type="radio" name="batch-mode" checked={mode === "review"} onChange={() => setMode("review")} className="mt-1" />
              <span>
                <span className="font-medium">Review</span>
                <span className="block text-muted-foreground">Fill each form and leave its tab open for you to check and submit.</span>
              </span>
            </label>
            <label className="flex items-start gap-2 text-sm">
              <input type="radio" name="batch-mode" checked={mode === "auto"} onChange={() => setMode("auto")} className="mt-1" />
              <span>
                <span className="font-medium">Auto</span>
                <span className="block text-muted-foreground">
                  Fill each form and submit it once every required question is filled. A security code is read from the profile's Gmail. A form
                  that can't be sent stays open for you.
                </span>
              </span>
            </label>
            {mode === "auto" && <GmailSignIn profiles={profiles.filter((p) => chosen.has(p.id))} />}
          </fieldset>

          <Button onClick={() => start.mutate()} disabled={count === 0 || start.isPending}>
            Start {count} {count === 1 ? "application" : "applications"}
          </Button>
          {start.error && (
            <p role="alert" className="text-sm text-destructive">
              {start.error.message}
            </p>
          )}
        </div>
      )}
    </div>
  );
}

/** Auto mode reads codes from Gmail in each profile's own Chrome, which the person signs in to once. */
function GmailSignIn({ profiles }: { profiles: Profile[] }) {
  const open = useMutation({
    mutationFn: async (id: string) => {
      const res = await api.profiles[":id"].gmail.$post({ param: { id } }).catch(unreachable);
      if (!res.ok) throw new Error("Gmail couldn't be opened in that profile's Chrome.");
    },
  });
  if (profiles.length === 0) return null;
  return (
    <div className="space-y-2 rounded-md bg-muted p-3 text-sm">
      <p>
        Each profile's Chrome must be signed in to that profile's Gmail. Open it to check, and sign in if asked. You only need to do this
        once.
      </p>
      <div className="flex flex-wrap gap-2">
        {profiles.map((p) => (
          <Button key={p.id} type="button" variant="outline" size="sm" onClick={() => open.mutate(p.id)} disabled={open.isPending}>
            Open Gmail for {fullName(p.details.personal)}
          </Button>
        ))}
      </div>
      {open.error && (
        <p role="alert" className="text-destructive">
          {open.error.message}
        </p>
      )}
    </div>
  );
}

function SetAside({ one, many, note, urls }: { one: string; many: string; note: string; urls: string[] }) {
  if (urls.length === 0) return null;
  return (
    <details className="text-sm">
      <summary className="cursor-pointer text-muted-foreground">
        {urls.length} {urls.length === 1 ? one : many}
      </summary>
      <p className="mt-1 text-muted-foreground">{note}</p>
      <ul className="mt-1 list-inside list-disc">
        {urls.map((url, i) => (
          <li key={i} className="truncate">
            {url}
          </li>
        ))}
      </ul>
    </details>
  );
}

function Queue({ items, profiles }: { items: BatchItem[]; profiles: Profile[] }) {
  const stop = useMutation({
    mutationFn: async () => {
      await api.batch.stop.$post().catch(unreachable);
    },
  });
  const nameOf = (id: string) => {
    const profile = profiles.find((p) => p.id === id);
    return profile ? fullName(profile.details.personal) : "Deleted profile";
  };
  const byProfile = [...new Set(items.map((i) => i.profileId))].map((id) => ({ id, items: items.filter((i) => i.profileId === id) }));
  const stoppable = items.filter(canStop).length;
  return (
    <section aria-label="Applications" className="space-y-4">
      <div className="flex items-center justify-between">
        <h2 className="text-xl font-semibold">Applications</h2>
        {stoppable > 0 && (
          <Button variant="outline" onClick={() => stop.mutate()} disabled={stop.isPending}>
            Stop {stoppable} not yet filling
          </Button>
        )}
      </div>
      {byProfile.map(({ id, items }) => (
        <section key={id} aria-label={nameOf(id)} className="space-y-2">
          <h3 className="font-medium">{nameOf(id)}</h3>
          <ol className="space-y-2">
            {items.map((item) => (
              <Row key={item.id} item={item} />
            ))}
          </ol>
        </section>
      ))}
    </section>
  );
}

function Row({ item }: { item: BatchItem }) {
  const title = item.title ? [item.title, item.company].filter(Boolean).join(" · ") : item.url;
  return (
    <li aria-label={title} className="space-y-1 rounded-md border p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="truncate font-medium">{title}</span>
        <div className="flex items-center gap-2">
          <Badge variant={item.status === "failed" ? "destructive" : ACTIVE.includes(item.status) ? "default" : "secondary"}>
            {STATUS[item.status]}
            {item.stopping && " then stopping"}
          </Badge>
          <Link
            to={`/apply/job?${new URLSearchParams({ url: item.url, profile: item.profileId })}`}
            className="text-sm hover:underline"
          >
            Details
          </Link>
        </div>
      </div>
      <Outcome item={item} />
    </li>
  );
}

function Outcome({ item }: { item: BatchItem }) {
  if (item.outcome) {
    const { filled, notFilled, leftForYou, submit, notRecorded } = item.outcome;
    const counts = `${filled} filled, ${notFilled} not filled, ${leftForYou} left for you.`;
    if (!submit) return <p className="text-sm text-muted-foreground">{counts} Check the tab in Chrome and submit it yourself.</p>;
    if (submit.submitted)
      return (
        <p className="text-sm text-muted-foreground">
          {counts} Submitted{submit.emailedCode && ", with the code emailed by the company"}. {submit.confirmation}
          {notRecorded && <span className="block text-destructive">It couldn't be recorded ({notRecorded}), so don't add this job again.</span>}
        </p>
      );
    return (
      <p className="text-sm text-muted-foreground">
        {counts} {NOT_SENT[submit.reason](submit.detail)}
      </p>
    );
  }
  if (!item.failure) return null;
  const failure = item.failure;
  if (failure.error === "applied-before") {
    const on = new Date(failure.at).toLocaleString();
    return (
      <p className="text-sm text-muted-foreground">
        {failure.confirmed
          ? `Already applied on ${on}.`
          : `Submit was clicked on ${on} with no confirmation seen. Check whether it went through before applying again.`}
      </p>
    );
  }
  const text =
    failure.error === "write-failed"
      ? `The AI couldn't write the answers: ${failure.message}`
      : failure.error === "fill-failed"
        ? `Filling failed: ${failure.message}`
        : failure.error === "crashed"
          ? failure.message
          : READ_ERRORS[failure.error];
  return <p className="text-sm text-destructive">{text}</p>;
}
