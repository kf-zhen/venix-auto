import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { FileText, Pencil, Trash2 } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { fullName, type Personal, type ProfileDetails } from "../../core/profiles/details";
import { ANSWER_LABELS, answerText, effectiveAnswers, type AnswerOverrides, type Answers } from "../../core/answers/answers";
import type { PrivateDetails } from "../../core/profiles/private";
import { PERSONAL_LABELS, formatPeriod } from "../../core/profiles/sync";
import { useCommonAnswers } from "@/answers";
import { ProfileAvatar } from "@/components/ProfileAvatar";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { api } from "@/api";
import { NOT_ENTERED, deleteConfirmed, notEntered } from "@/profile-edit";
import { resumeUrl } from "@/resume";

export function ProfilePage() {
  const { id = "" } = useParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const profile = useQuery({
    queryKey: ["profiles", id],
    queryFn: async () => {
      const body = await (await api.profiles[":id"].$get({ param: { id } })).json();
      return "error" in body ? null : body;
    },
    // Notices when the user closes the Chrome window.
    refetchInterval: 3000,
  });

  const openChrome = useMutation({
    mutationFn: async () => {
      const body = await (await api.profiles[":id"].browser.$post({ param: { id } })).json();
      if ("error" in body) throw new Error("message" in body ? body.message : "Could not open Chrome.");
      return body;
    },
    onSuccess: (updated) => queryClient.setQueryData(["profiles", id], updated),
  });

  const remove = useMutation({
    mutationFn: async () => {
      const res = await api.profiles[":id"].$delete({ param: { id } });
      if (!res.ok) throw new Error("Could not delete the profile.");
    },
    onSuccess: async () => {
      queryClient.removeQueries({ queryKey: ["profiles", id] });
      await queryClient.invalidateQueries({ queryKey: ["profiles"] });
      navigate("/");
    },
  });

  if (profile.isPending) return null;
  if (!profile.data)
    return (
      <p>
        Profile not found. <Link to="/">Back to profiles</Link>
      </p>
    );

  const p = profile.data;
  const name = fullName(p.details.personal);
  return (
    <section className="space-y-8">
      <Link to="/" className="text-sm text-muted-foreground hover:underline">
        ← Profiles
      </Link>

      <div className="flex flex-wrap items-center gap-4">
        <ProfileAvatar initials={p.avatar.initials} color={p.avatar.color} size="lg" />
        <div className="flex-1 space-y-1">
          <h1 className="text-2xl font-semibold">{name}</h1>
          {p.details.personal.title && <p className="text-muted-foreground">{p.details.personal.title}</p>}
          <Badge variant={p.browserOpen ? "default" : "secondary"}>Chrome {p.browserOpen ? "open" : "closed"}</Badge>
        </div>
      </div>

      <div className="flex flex-wrap gap-2">
        <Button onClick={() => openChrome.mutate()} disabled={openChrome.isPending}>
          {openChrome.isPending ? "Opening…" : p.browserOpen ? "Show Chrome" : "Open Chrome"}
        </Button>
        <Button variant="outline" asChild>
          <Link to={`/profiles/${id}/edit`}>
            <Pencil /> Edit
          </Link>
        </Button>
        {p.resume && (
          <Button variant="outline" asChild>
            <a href={resumeUrl(id)} target="_blank" rel="noreferrer">
              <FileText /> {p.resume.fileName}
            </a>
          </Button>
        )}
        <DeleteProfile name={name} onDelete={() => remove.mutate()} />
      </div>
      {openChrome.error && <p className="text-sm text-destructive">{openChrome.error.message}</p>}
      {remove.error && <p className="text-sm text-destructive">{remove.error.message}</p>}

      <Separator />
      <div className="grid items-start gap-10 lg:grid-cols-2">
        <Details details={p.details} />
        <div className="space-y-8">
          <Private details={p.privateDetails} />
          <ProfileAnswers own={p.answers} />
        </div>
      </div>
    </section>
  );
}

function DeleteProfile({ name, onDelete }: { name: string; onDelete: () => void }) {
  const [typed, setTyped] = useState("");
  return (
    <AlertDialog onOpenChange={() => setTyped("")}>
      <AlertDialogTrigger asChild>
        <Button variant="ghost" className="ml-auto text-destructive">
          <Trash2 /> Delete
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Delete {name}?</AlertDialogTitle>
          <AlertDialogDescription>
            This removes the profile, its resume and its Chrome folder, including every site it is logged in to. This
            can't be undone.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <div className="space-y-1.5">
          <Label htmlFor="delete-confirm">Type {name} to confirm</Label>
          <Input id="delete-confirm" autoComplete="off" value={typed} onChange={(e) => setTyped(e.target.value)} />
        </div>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction variant="destructive" disabled={!deleteConfirmed(typed, name)} onClick={onDelete}>
            Delete profile
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

function Rows({ rows }: { rows: [string, ReactNode][] }) {
  return (
    <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-[auto_1fr]">
      {rows.map(([label, text]) => (
        <div key={label} className="contents">
          <dt className="text-muted-foreground">{label}</dt>
          <dd className="break-all">{text}</dd>
        </div>
      ))}
    </dl>
  );
}

function Private({ details }: { details: PrivateDetails }) {
  const a = details.address;
  const address = [a.line1, a.line2, [a.city, [a.state, a.zip].filter(Boolean).join(" ")].filter(Boolean).join(", "), a.county && `${a.county} County`, a.country]
    .filter(Boolean)
    .join("\n");
  const rows: [string, string][] = [
    ["Address", address],
    ["SSN, last 4 digits", details.ssnLast4],
    ["Date of birth", details.dateOfBirth],
  ];
  return (
    <Block title="Private details">
      <Rows rows={rows.map(([label, text]) => [label, notEntered(text) ? <Missing /> : <span className="whitespace-pre-line">{text}</span>])} />
    </Block>
  );
}

function ProfileAnswers({ own }: { own: AnswerOverrides }) {
  const common = useCommonAnswers();
  if (!common.data) return null;
  const answers = effectiveAnswers(common.data, own);
  const questions = Object.keys(ANSWER_LABELS) as (keyof Answers)[];
  return (
    <Block title="Application answers">
      <Rows
        rows={questions.map((q) => [
          ANSWER_LABELS[q],
          <>
            {answerText(q, answers[q])}
            {own[q] === undefined && <span className="text-muted-foreground"> · common</span>}
          </>,
        ])}
      />
    </Block>
  );
}

function Block({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-3">
      <h2 className="text-lg font-semibold">{title}</h2>
      {children}
    </section>
  );
}

/** Marks a field with nothing entered, so it stands out. */
const Missing = () => <span className={NOT_ENTERED}>Not entered</span>;
const Empty = () => (
  <p className="text-sm">
    <Missing />
  </p>
);

function Details({ details }: { details: ProfileDetails }) {
  const p = details.personal;
  const preferred = `${p.preferredFirstName} ${p.preferredLastName}`.trim();
  const rows: [string, ReactNode][] = [
    ...(preferred && preferred !== `${p.firstName} ${p.lastName}` ? [["Preferred name", preferred] as [string, string]] : []),
    ...(["title", "email", "phone", "location", "linkedin", "github"] as const).map((f): [string, ReactNode] => [
      PERSONAL_LABELS[f],
      notEntered(p[f]) ? <Missing /> : p[f],
    ]),
  ];
  return (
    <div className="space-y-8">
      <Block title="Personal details">
        <Rows rows={rows} />
      </Block>

      <Block title="Summary">
        {details.summary ? <p className="text-sm whitespace-pre-wrap">{details.summary}</p> : <Empty />}
      </Block>

      <Block title="Skills">
        {details.skills.length ? (
          <dl className="space-y-1 text-sm">
            {details.skills.map((g, i) => (
              <div key={i}>
                {g.category && <dt className="inline font-medium">{g.category}: </dt>}
                <dd className="inline">{g.items.join(", ")}</dd>
              </div>
            ))}
          </dl>
        ) : (
          <Empty />
        )}
      </Block>

      <Block title="Professional experience">
        {details.experience.length ? (
          details.experience.map((e, i) => (
            <article key={i} className="space-y-1 text-sm">
              <div className="flex flex-wrap justify-between gap-x-4">
                <p>
                  <span className="font-medium">{e.company}</span>
                  {e.title && <span className="italic">, {e.title}</span>}
                </p>
                <p className="text-muted-foreground">{[formatPeriod(e.period), e.location].filter(Boolean).join(" | ")}</p>
              </div>
              {e.projects.map((proj, j) => (
                <div key={j} className="space-y-1">
                  {(proj.name || proj.description) && (
                    <p className="font-medium">{[proj.name, proj.description].filter(Boolean).join(" — ")}</p>
                  )}
                  {proj.bullets.length > 0 && (
                    <ul className="list-disc space-y-0.5 pl-5">
                      {proj.bullets.map((b, k) => (
                        <li key={k}>{b}</li>
                      ))}
                    </ul>
                  )}
                </div>
              ))}
            </article>
          ))
        ) : (
          <Empty />
        )}
      </Block>

      <Block title="Education">
        {details.education.length ? (
          details.education.map((e, i) => (
            <article key={i} className="flex flex-wrap justify-between gap-x-4 text-sm">
              <p>
                <span className="font-medium">{e.college}</span>
                {(e.degree || e.major) && <span className="italic">, {[e.degree, e.major].filter(Boolean).join(", ")}</span>}
              </p>
              <p className="text-muted-foreground">{[formatPeriod(e.period), e.location].filter(Boolean).join(" | ")}</p>
            </article>
          ))
        ) : (
          <Empty />
        )}
      </Block>
    </div>
  );
}
