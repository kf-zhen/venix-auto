import { Plus, X } from "lucide-react";
import type { ReactNode } from "react";
import { AVATAR_COLORS, defaultAvatarColor, initials, type AvatarColor } from "../../../core/profiles/avatar";
import {
  emptyEducation,
  emptyExperience,
  followLegalName,
  fullName,
  type Education,
  type Experience,
  type Personal,
  type ProfileDetails,
  type Project,
  type SkillGroup,
} from "../../../core/profiles/details";
import type { AnswerOverrides } from "../../../core/answers/answers";
import { ADDRESS_LABELS, type Address, type PrivateDetails } from "../../../core/profiles/private";
import { pickAddress } from "../../../core/profiles/address-search";
import { PERSONAL_LABELS } from "../../../core/profiles/sync";
import { AnswerFields } from "@/components/AnswerFields";
import { ProfileAvatar, avatarBg } from "@/components/ProfileAvatar";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import { useCommonAnswers } from "@/answers";
import { AddressSearchField } from "./AddressSearchField";
import { ListField, PeriodField, TextField } from "./inputs";

export type ProfileFormValue = {
  details: ProfileDetails;
  color: AvatarColor | null;
  privateDetails: PrivateDetails;
  answers: AnswerOverrides;
};

/** The color shown: the picked one, or one derived from the name until a color is picked. */
export const effectiveColor = (v: ProfileFormValue) => v.color ?? defaultAvatarColor(fullName(v.details.personal));

const replaceAt = <T,>(list: readonly T[], i: number, item: T) => list.map((x, j) => (j === i ? item : x));
const removeAt = <T,>(list: readonly T[], i: number) => list.filter((_, j) => j !== i);

export function ProfileForm({ value, onChange }: { value: ProfileFormValue; onChange: (v: ProfileFormValue) => void }) {
  const { details } = value;
  const color = effectiveColor(value);
  const setDetails = (patch: Partial<ProfileDetails>) => onChange({ ...value, details: { ...details, ...patch } });
  const common = useCommonAnswers();

  return (
    // Two columns on a wide window: the resume's details on the left, what only applications ask on the right.
    <div className="grid items-start gap-10 lg:grid-cols-2">
      <div className="space-y-10">
        <Section title="Personal details">
          <div className="flex items-center gap-4">
            <ProfileAvatar initials={initials(`${details.personal.firstName} ${details.personal.lastName}`)} color={color} size="lg" />
            <fieldset className="space-y-2">
              <legend className="text-sm font-medium">Avatar color</legend>
              <div className="flex flex-wrap gap-2">
                {AVATAR_COLORS.map((c) => (
                  <button
                    key={c}
                    type="button"
                    aria-label={c}
                    aria-pressed={c === color}
                    onClick={() => onChange({ ...value, color: c })}
                    className={cn(
                      "size-7 rounded-full ring-offset-2 ring-offset-background transition",
                      avatarBg[c],
                      c === color && "ring-2 ring-foreground",
                    )}
                  />
                ))}
              </div>
            </fieldset>
          </div>
          <PersonalFields value={details.personal} onChange={(personal) => setDetails({ personal })} />
        </Section>

        <Section title="Summary">
          <TextField label="Summary" multiline value={details.summary} onChange={(summary) => setDetails({ summary })} />
        </Section>

        <Section
          title="Skills"
          onAdd={() => setDetails({ skills: [...details.skills, { category: "", items: [] }] })}
          addLabel="Add skill group"
        >
          {details.skills.map((group, i) => (
            <Entry key={i} onRemove={() => setDetails({ skills: removeAt(details.skills, i) })} removeLabel="Remove skill group">
              <SkillGroupFields value={group} onChange={(g) => setDetails({ skills: replaceAt(details.skills, i, g) })} />
            </Entry>
          ))}
        </Section>

        <Section
          title="Professional experience"
          onAdd={() => setDetails({ experience: [...details.experience, emptyExperience()] })}
          addLabel="Add experience"
        >
          {details.experience.map((job, i) => (
            <Entry key={i} onRemove={() => setDetails({ experience: removeAt(details.experience, i) })} removeLabel="Remove experience">
              <ExperienceFields value={job} onChange={(e) => setDetails({ experience: replaceAt(details.experience, i, e) })} />
            </Entry>
          ))}
        </Section>

        <Section
          title="Education"
          onAdd={() => setDetails({ education: [...details.education, emptyEducation()] })}
          addLabel="Add education"
        >
          {details.education.map((school, i) => (
            <Entry key={i} onRemove={() => setDetails({ education: removeAt(details.education, i) })} removeLabel="Remove education">
              <EducationFields value={school} onChange={(e) => setDetails({ education: replaceAt(details.education, i, e) })} />
            </Entry>
          ))}
        </Section>
      </div>

      <div className="space-y-10">
        <Section title="Private details" note="Not on the resume; a resume never changes these.">
          <PrivateFields value={value.privateDetails} onChange={(privateDetails) => onChange({ ...value, privateDetails })} />
        </Section>

        <Section title="Application answers" note="Each question follows the common answers unless this profile has its own.">
          {common.data && (
            <AnswerFields value={value.answers} common={common.data} onChange={(answers) => onChange({ ...value, answers })} />
          )}
        </Section>
      </div>
    </div>
  );
}

const ADDRESS_ROWS: (keyof Address)[][] = [["line1"], ["line2"], ["city", "state"], ["county", "zip"], ["country"]];

function PrivateFields({ value, onChange }: { value: PrivateDetails; onChange: (v: PrivateDetails) => void }) {
  return (
    <div className="space-y-4">
      {ADDRESS_ROWS.map((row) => (
        <div key={row.join()} className="grid gap-4 sm:grid-cols-2">
          {row.map((f) => {
            const className = row.length === 1 ? "sm:col-span-2" : undefined;
            const label = ADDRESS_LABELS[f];
            const set = (v: string) => onChange({ ...value, address: { ...value.address, [f]: v } });
            return f === "line2" ? (
              <TextField key={f} className={className} label={label} value={value.address[f]} onChange={set} />
            ) : (
              <AddressSearchField
                key={f}
                className={className}
                label={label}
                field={f}
                near={{ state: value.address.state, country: value.address.country }}
                hint={f === "line1" ? "Street, city, county and ZIP suggestions come from OpenStreetMap; only what you type is sent." : undefined}
                value={value.address[f]}
                onChange={set}
                onPick={(s) => onChange({ ...value, address: pickAddress(value.address, s) })}
              />
            );
          })}
        </div>
      ))}
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField
          label="SSN, last 4 digits"
          inputMode="numeric"
          maxLength={4}
          value={value.ssnLast4}
          onChange={(ssnLast4) => onChange({ ...value, ssnLast4 })}
        />
        <TextField label="Date of birth" type="date" value={value.dateOfBirth} onChange={(dateOfBirth) => onChange({ ...value, dateOfBirth })} />
      </div>
    </div>
  );
}

function Section(props: { title: string; note?: string; children: ReactNode; onAdd?: () => void; addLabel?: string }) {
  return (
    <section className="space-y-4">
      <div className="space-y-1">
        <h2 className="text-lg font-semibold">{props.title}</h2>
        {props.note && <p className="text-sm text-muted-foreground">{props.note}</p>}
      </div>
      {props.children}
      {props.onAdd && (
        <Button type="button" variant="outline" size="sm" onClick={props.onAdd}>
          <Plus /> {props.addLabel}
        </Button>
      )}
    </section>
  );
}

function Entry(props: { children: ReactNode; onRemove: () => void; removeLabel: string }) {
  return (
    <Card>
      <CardContent className="relative space-y-4">
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="absolute top-0 right-4"
          aria-label={props.removeLabel}
          onClick={props.onRemove}
        >
          <X />
        </Button>
        {props.children}
      </CardContent>
    </Card>
  );
}

const PERSONAL_TYPES: Partial<Record<keyof Personal, string>> = { email: "email", phone: "tel", linkedin: "url", github: "url" };

const NAME_ROWS: (keyof Personal)[][] = [
  ["firstName", "middleName", "lastName"],
  ["preferredFirstName", "preferredLastName"],
];
const OTHER_FIELDS: (keyof Personal)[] = ["title", "email", "phone", "location", "linkedin", "github"];

function PersonalFields({ value, onChange }: { value: Personal; onChange: (v: Personal) => void }) {
  const field = (name: keyof Personal) => (
    <TextField
      key={name}
      label={PERSONAL_LABELS[name]}
      type={PERSONAL_TYPES[name] ?? "text"}
      value={value[name]}
      onChange={(v) => onChange(followLegalName(value, { ...value, [name]: v }))}
      autoFocus={name === "firstName"}
    />
  );
  return (
    <div className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-3">{NAME_ROWS[0]!.map(field)}</div>
      <div className="grid gap-4 sm:grid-cols-3">{NAME_ROWS[1]!.map(field)}</div>
      <div className="grid gap-4 sm:grid-cols-2">{OTHER_FIELDS.map(field)}</div>
    </div>
  );
}

function SkillGroupFields({ value, onChange }: { value: SkillGroup; onChange: (v: SkillGroup) => void }) {
  return (
    <div className="space-y-4 pr-10">
      <TextField label="Category" value={value.category} onChange={(category) => onChange({ ...value, category })} />
      <ListField label="Skills" separator="," hint="Separate skills with commas." value={value.items} onChange={(items) => onChange({ ...value, items })} rows={2} />
    </div>
  );
}

function ExperienceFields({ value, onChange }: { value: Experience; onChange: (v: Experience) => void }) {
  const set = (patch: Partial<Experience>) => onChange({ ...value, ...patch });
  return (
    <>
      <div className="grid gap-4 pr-10 sm:grid-cols-2">
        <TextField label="Company" value={value.company} onChange={(company) => set({ company })} />
        <TextField label="Title" value={value.title} onChange={(title) => set({ title })} />
        <TextField label="Location" value={value.location} onChange={(location) => set({ location })} />
      </div>
      <PeriodField value={value.period} onChange={(period) => set({ period })} currentLabel="I work here now" />
      {value.projects.map((project, i) => (
        <div key={i} className="space-y-3 border-l-2 pl-4">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-medium">Project {value.projects.length > 1 ? i + 1 : ""}</h3>
            {value.projects.length > 1 && (
              <Button type="button" variant="ghost" size="sm" onClick={() => set({ projects: removeAt(value.projects, i) })}>
                Remove project
              </Button>
            )}
          </div>
          <ProjectFields value={project} onChange={(p) => set({ projects: replaceAt(value.projects, i, p) })} />
        </div>
      ))}
      <Button
        type="button"
        variant="ghost"
        size="sm"
        onClick={() => set({ projects: [...value.projects, { name: "", description: "", bullets: [] }] })}
      >
        <Plus /> Add project
      </Button>
    </>
  );
}

function ProjectFields({ value, onChange }: { value: Project; onChange: (v: Project) => void }) {
  return (
    <>
      <TextField label="Project name" value={value.name} onChange={(name) => onChange({ ...value, name })} />
      <TextField label="Description" value={value.description} onChange={(description) => onChange({ ...value, description })} />
      <ListField label="Details" separator={"\n"} hint="One point per line." rows={5} value={value.bullets} onChange={(bullets) => onChange({ ...value, bullets })} />
    </>
  );
}

function EducationFields({ value, onChange }: { value: Education; onChange: (v: Education) => void }) {
  const set = (patch: Partial<Education>) => onChange({ ...value, ...patch });
  return (
    <>
      <div className="grid gap-4 pr-10 sm:grid-cols-2">
        <TextField label="College" value={value.college} onChange={(college) => set({ college })} />
        <TextField label="Degree" placeholder="Master of Science" value={value.degree} onChange={(degree) => set({ degree })} />
        <TextField label="Major" value={value.major} onChange={(major) => set({ major })} />
        <TextField label="Location" value={value.location} onChange={(location) => set({ location })} />
      </div>
      <PeriodField value={value.period} onChange={(period) => set({ period })} currentLabel="I study here now" />
    </>
  );
}
