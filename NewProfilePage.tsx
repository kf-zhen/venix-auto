import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { useNavigate } from "react-router";
import { emptyDetails, type ProfileDetails } from "../../core/profiles/details";
import { emptyPrivateDetails } from "../../core/profiles/private";
import { ProfileForm, effectiveColor, type ProfileFormValue } from "@/components/profile-form/ProfileForm";
import { ResumePicker } from "@/components/ResumePicker";
import { ResumeReading } from "@/components/ResumeReading";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { api } from "@/api";
import { useConfirmLeave } from "@/leave-guard";
import { keepEnterFromSaving, unsaved } from "@/profile-edit";
import { attachResume, useResumeReader } from "@/resume";

export const SAVE_ERRORS: Record<string, string> = {
  "name-required": "Enter a first and last name.",
  "name-taken": "Another profile already has this name.",
  "ssn-invalid": "The SSN field takes the last 4 digits only.",
  "date-of-birth-invalid": "Enter a real date of birth.",
};

export function NewProfilePage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [blank] = useState<ProfileFormValue>(() => ({
    details: emptyDetails(),
    color: null,
    privateDetails: emptyPrivateDetails(),
    answers: {},
  }));
  const [value, setValue] = useState(blank);
  const [resumeFile, setResumeFile] = useState<File | null>(null);
  const reader = useResumeReader();
  const before = useRef(value);
  const leave = useConfirmLeave(resumeFile !== null || reader.reading || unsaved(blank, value));

  /** A read resume fills the whole form; the preferred name defaults to the legal one. */
  const fillFrom = (details: ProfileDetails) => {
    const p = details.personal;
    const personal = { ...p, preferredFirstName: p.preferredFirstName || p.firstName, preferredLastName: p.preferredLastName || p.lastName };
    setValue((v) => ({ ...v, details: { ...details, personal } }));
  };

  const readResume = (file: File) => {
    before.current = value;
    reader
      .read(file, {
        onPartial: fillFrom,
        onDone: (details) => {
          fillFrom(details);
          setResumeFile(file);
        },
      })
      // Failed or cancelled: put the form back as it was, so half-read details cannot be saved.
      .catch(() => setValue(before.current));
  };

  const cancelReading = () => {
    reader.cancel();
    setValue(before.current);
  };

  const create = useMutation({
    mutationFn: async () => {
      const res = await api.profiles.$post({ json: { ...value, color: effectiveColor(value) } });
      const body = await res.json();
      if ("error" in body) throw new Error((typeof body.error === "string" && SAVE_ERRORS[body.error]) || "Could not create the profile.");
      if (resumeFile) await attachResume(body.id, resumeFile);
      return body;
    },
    onSuccess: async (profile) => {
      await queryClient.invalidateQueries({ queryKey: ["profiles"] });
      leave();
      navigate(`/profiles/${profile.id}`);
    },
  });

  return (
    <section className="space-y-8">
      <h1 className="text-2xl font-semibold">New profile</h1>

      <Card>
        <CardContent className="flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-1">
            <p className="font-medium">Start from a resume</p>
            <p className="text-sm text-muted-foreground">
              {resumeFile
                ? `Filled from ${resumeFile.name}. Check every field before saving; the file is attached to the profile.`
                : "Upload a PDF and the form below fills itself in. You check it before saving."}
            </p>
          </div>
          {reader.reading ? null : (
            <ResumePicker label={resumeFile ? "Use another resume" : "Fill from resume"} onPick={readResume} />
          )}
          {reader.file && <ResumeReading fileName={reader.file.name} what="Filling in the form." onCancel={cancelReading} />}
          {reader.error && <p className="w-full text-sm text-destructive">{reader.error.message}</p>}
        </CardContent>
      </Card>

      <form
        className="space-y-8"
        onKeyDown={keepEnterFromSaving}
        onSubmit={(e) => {
          e.preventDefault();
          create.mutate();
        }}
        onChange={() => create.reset()}
      >
        {/* Read-only while a resume fills it, so nothing typed is overwritten. */}
        <fieldset disabled={reader.reading} className="min-w-0 space-y-8 disabled:opacity-80">
          <ProfileForm value={value} onChange={setValue} />
        </fieldset>
        <SaveBar error={create.error?.message} pending={create.isPending || reader.reading} label="Create profile" onCancel={() => navigate("/")} />
      </form>
    </section>
  );
}

export function SaveBar(props: { error?: string; pending: boolean; label: string; onCancel: () => void }) {
  return (
    <div className="sticky bottom-0 -mx-8 space-y-2 border-t bg-background/95 px-8 py-4 backdrop-blur">
      {props.error && <p className="text-sm text-destructive">{props.error}</p>}
      <div className="flex gap-2">
        <Button type="submit" disabled={props.pending}>
          {props.pending ? "Saving…" : props.label}
        </Button>
        <Button type="button" variant="ghost" onClick={props.onCancel}>
          Cancel
        </Button>
      </div>
    </div>
  );
}
