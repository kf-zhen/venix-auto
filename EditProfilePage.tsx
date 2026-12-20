import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import type { ProfileDetails } from "../../core/profiles/details";
import { applyChanges, resumeChanges, type Change } from "../../core/profiles/sync";
import { ProfileForm, effectiveColor, type ProfileFormValue } from "@/components/profile-form/ProfileForm";
import { ResumePicker } from "@/components/ResumePicker";
import { ResumeReading } from "@/components/ResumeReading";
import { SyncDialog } from "@/components/SyncDialog";
import { Card, CardContent } from "@/components/ui/card";
import { api } from "@/api";
import { useConfirmLeave } from "@/leave-guard";
import { keepEnterFromSaving, unsaved } from "@/profile-edit";
import { attachResume, useResumeReader } from "@/resume";
import { SAVE_ERRORS, SaveBar } from "./NewProfilePage";

export function EditProfilePage() {
  const { id = "" } = useParams();
  const profile = useQuery({
    queryKey: ["profiles", id],
    queryFn: async () => {
      const body = await (await api.profiles[":id"].$get({ param: { id } })).json();
      return "error" in body ? null : body;
    },
  });

  if (profile.isPending) return null;
  if (!profile.data)
    return (
      <p>
        Profile not found. <Link to="/">Back to profiles</Link>
      </p>
    );
  // Mounted once the profile has loaded, so the form starts from the saved values.
  return <EditForm id={id} initial={{ details: profile.data.details, color: profile.data.avatar.color, privateDetails: profile.data.privateDetails, answers: profile.data.answers }} />;
}

type Incoming = { file: File; details: ProfileDetails; changes: Change[] };

function EditForm({ id, initial }: { id: string; initial: ProfileFormValue }) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [value, setValue] = useState(initial);
  const [incoming, setIncoming] = useState<Incoming | null>(null);
  const [resumeFile, setResumeFile] = useState<File | null>(null);
  const reader = useResumeReader();
  const leave = useConfirmLeave(resumeFile !== null || unsaved(initial, value));

  const save = useMutation({
    mutationFn: async () => {
      const res = await api.profiles[":id"].$put({ param: { id }, json: { ...value, color: effectiveColor(value) } });
      const body = await res.json();
      if ("error" in body) throw new Error((typeof body.error === "string" && SAVE_ERRORS[body.error]) || "Could not save the profile.");
      if (resumeFile) await attachResume(id, resumeFile);
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["profiles"] });
      leave();
      navigate(`/profiles/${id}`);
    },
  });

  return (
    <section className="space-y-8">
      <Link to={`/profiles/${id}`} className="text-sm text-muted-foreground hover:underline">
        ← Back to profile
      </Link>
      <h1 className="text-2xl font-semibold">Edit profile</h1>

      <Card>
        <CardContent className="flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-1">
            <p className="font-medium">Update from a newer resume</p>
            <p className="text-sm text-muted-foreground">
              {resumeFile
                ? `${resumeFile.name} replaces the attached resume when you save.`
                : "See what changed and pick which changes to take."}
            </p>
          </div>
          {reader.reading ? null : (
            <ResumePicker
              label="Upload newer resume"
              onPick={(file) =>
                reader
                  .read(file, {
                    onDone: (details) => setIncoming({ file, details, changes: resumeChanges(value.details, details) }),
                  })
                  .catch(() => {})
              }
            />
          )}
          {reader.file && <ResumeReading fileName={reader.file.name} what="Looking for changes." onCancel={reader.cancel} />}
          {reader.error && <p className="w-full text-sm text-destructive">{reader.error.message}</p>}
        </CardContent>
      </Card>

      <SyncDialog
        fileName={incoming?.file.name ?? ""}
        changes={incoming?.changes ?? null}
        onClose={() => setIncoming(null)}
        onApply={(ids) => {
          if (!incoming) return;
          setValue((v) => ({ ...v, details: applyChanges(v.details, incoming.details, ids) }));
          setResumeFile(incoming.file);
          setIncoming(null);
        }}
      />

      <form
        className="space-y-8"
        onKeyDown={keepEnterFromSaving}
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate();
        }}
        onChange={() => save.reset()}
      >
        <ProfileForm value={value} onChange={setValue} />
        <SaveBar error={save.error?.message} pending={save.isPending} label="Save" onCancel={() => navigate(`/profiles/${id}`)} />
      </form>
    </section>
  );
}
