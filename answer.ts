import { answerText, effectiveAnswers, workAuthorization, type Answers, type ChoiceQuestion } from "../answers/answers";
import { fieldKind, type FieldKind } from "../jobs/kinds";
import type { FormField, JobPosting } from "../jobs/posting";
import { byStartDesc, fullName } from "../profiles/details";
import type { Profile } from "../profiles/profile";
import { isRemoteAnywhere, isUsLocation, mentionsUs, stateMatchers } from "./places";
import { isUsCountry } from "../profiles/private";

/**
 * Where an answer came from: the resume details, private details, the profile's own or the common answers,
 * or a standing answer that is the same for every job and profile.
 */
export type AnswerSource = "resume" | "private" | "profile" | "common" | "fixed";

/**
 * Why a question is left: nothing recognises it (the AI writes it), the profile has no answer for it,
 * no option fits the answer, it depends on the job's country, the answer can't go in that kind of field,
 * or it is the person's own call (a consent that asks for typed words).
 */
export type LeftReason = "unknown" | "missing" | "no-option" | "depends-on-country" | "wrong-type" | "needs-you";

export type FieldValue = { type: "text"; text: string } | { type: "options"; values: string[] } | { type: "file"; file: "resume" };

export type FieldAnswer =
  | { fieldId: string; status: "answered"; kind: FieldKind; source: AnswerSource; value: FieldValue; shown: string }
  | { fieldId: string; status: "left"; kind: FieldKind | null; reason: LeftReason };

export type AnswerFacts = {
  profile: Pick<Profile, "details" | "privateDetails" | "answers" | "resume">;
  common: Answers;
  today: Date;
};

/** What the profile says for a question, before it meets the field: text plus how to find it among options. */
type Intent =
  | { said: string; matchers: RegExp[]; source: AnswerSource; /** Every option a matcher finds is chosen, on a multi-select. */ all?: boolean }
  | { file: "resume"; fileName: string; source: AnswerSource }
  | { left: LeftReason };

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const exactly = (text: string) => new RegExp(`^\\s*${escape(text.trim())}\\s*$`, "i");
const YES = /^\s*yes\b/i;
const NO = /^\s*no\b/i;
const DECLINE = /decline|(don.?t|do not) (wish|want) to|prefer not|not to (say|answer|disclose)|choose not/i;

function say(text: string, source: AnswerSource, matchers?: RegExp[]): Intent {
  return text.trim() ? { said: text.trim(), matchers: matchers ?? [exactly(text)], source } : { left: "missing" };
}
const yesNo = (yes: boolean, source: AnswerSource): Intent => say(yes ? "Yes" : "No", source, [yes ? YES : NO]);
const declined = (source: AnswerSource): Intent => say("Decline to answer", source, [DECLINE]);

/** How each answer appears among a form's options, most specific first. */
const OPTION_MATCHERS: { [Q in ChoiceQuestion]: Record<string, RegExp[]> } = {
  workAuthorization: {},
  gender: { male: [/^\s*(male|man)\b/i], female: [/^\s*(female|woman)\b/i], "non-binary": [/non-?binary/i] },
  pronouns: { "he-him": [/\bhe\s*\/\s*him/i], "she-her": [/\bshe\s*\/\s*her/i], "they-them": [/\bthey\s*\/\s*them/i] },
  hispanicLatino: { yes: [YES, /^\s*hispanic/i], no: [NO, /not hispanic/i] },
  race: {
    "east-asian": [/\beast asian/i, /^\s*asian\b/i],
    "south-asian": [/\bsouth asian/i, /^\s*asian\b/i],
    "southeast-asian": [/southeast asian/i, /^\s*asian\b/i],
    "american-indian": [/american indian|alaska/i],
    black: [/\bblack\b|african american/i],
    "pacific-islander": [/hawaiian|pacific islander/i],
    white: [/^\s*white\b/i],
    "middle-eastern": [/middle eastern|north african/i, /^\s*white\b/i],
    "two-or-more": [/two or more/i],
  },
  veteran: {
    "not-veteran": [/not a veteran|never served|no military service/i, /not a protected veteran/i, NO],
    "protected-veteran": [/^\s*i identify as (one or more|a protected)/i, /belong to a classification of protected/i, /^\s*(i am a )?protected veteran/i],
    veteran: [/non-protected veteran/i, /do not belong to a classification/i, /not a protected veteran/i],
  },
  disability: { no: [NO], yes: [YES] },
  transgender: { no: [NO], yes: [YES] },
  sexualOrientation: {
    heterosexual: [/heterosexual|straight/i],
    gay: [/^\s*gay\b/i],
    lesbian: [/lesbian/i],
    bisexual: [/bisexual/i],
    asexual: [/asexual/i],
    queer: [/^\s*queer\b/i],
  },
  relocate: { yes: [YES], no: [NO] },
};

const REFUSES = /^\s*(no\b|i (do not|don.?t)\b)|\bdecline|\bdisagree/i;

const AGREEMENT = /^\s*((i\s+)?(understand\s+and\s+)?(agree|acknowledge|understand|certify|consent|confirm|accept|have read|attest))/i;

/**
 * A consent or acknowledgement: every option worded as an agreement, or a lone checkbox that doesn't refuse. A plain
 * "Yes" only when the question is required: an optional one is an opt-in, like marketing texts. Anything else
 * (typed words such as a signature, "True"/"False", an optional Yes) stays the person's.
 */
function agree(field: FormField): Intent {
  if (field.type !== "single-select" && field.type !== "multi-select") return { left: "needs-you" };
  const agrees = (label: string) => !REFUSES.test(label) && (AGREEMENT.test(label) || (field.required && YES.test(label)));
  let labels = field.options.map((o) => o.label).filter(agrees);
  if (labels.length === 0 && field.options.length === 1 && !REFUSES.test(field.options[0]!.label) && !NO.test(field.options[0]!.label))
    labels = [field.options[0]!.label];
  if (field.type === "single-select") labels = labels.slice(0, 1);
  if (labels.length === 0) return { left: "needs-you" };
  return { said: labels.join(", "), matchers: labels.map(exactly), source: "fixed", all: true };
}

/** Where the person heard about a job, in the order they want it said. */
const HEARD_ABOUT = [/careers? (page|site|website)|company'?s? (careers? )?(web)?site|company careers?\b/i, /linked\s?in/i, /google|search engine|online search|web search/i];

function intentFor(kind: FieldKind, field: FormField, posting: JobPosting, facts: AnswerFacts): Intent {
  const { details, privateDetails, resume, answers: own } = facts.profile;
  const p = details.personal;
  const address = privateDetails.address;
  const answers = effectiveAnswers(facts.common, own);
  const sourceOf = (...questions: (keyof Answers)[]): AnswerSource =>
    questions.some((q) => own[q] !== undefined) ? "profile" : "common";
  const choice = (q: ChoiceQuestion): Intent => {
    const value = answers[q];
    if (value === "decline") return declined(sourceOf(q));
    return say(answerText(q, value), sourceOf(q), OPTION_MATCHERS[q][value]);
  };
  const currentJob = details.experience.find((e) => e.period.current) ?? [...details.experience].sort(byStartDesc)[0];
  /** Work authorization is only known for the US. A remote job naming no place is done from where the person lives. */
  const inUs =
    mentionsUs(field.label) || isUsLocation(posting.location) || (isRemoteAnywhere(posting.location) && isUsCountry(address.country));

  switch (kind) {
    case "first-name": return say(p.firstName, "resume");
    case "middle-name": return say(p.middleName, "resume");
    case "last-name": return say(p.lastName, "resume");
    case "full-name": return say(fullName(p), "resume");
    case "preferred-first-name": return say(p.preferredFirstName || p.firstName, "resume");
    case "preferred-full-name": return say(`${p.preferredFirstName || p.firstName} ${p.preferredLastName || p.lastName}`, "resume");
    case "email": return say(p.email, "resume");
    case "phone": return say(p.phone, "resume");
    // Forms match the location against a list of places, so the home city beats the resume's free text.
    case "location":
      return address.city ? say([address.city, address.state].filter(Boolean).join(", "), "private") : say(p.location, "resume");
    case "linkedin": return say(p.linkedin, "resume");
    case "github": return say(p.github, "resume");
    case "current-company": return say(currentJob?.company ?? "", "resume");
    case "current-title": return say(currentJob?.title ?? "", "resume");
    case "resume": return resume ? { file: "resume", fileName: resume.fileName, source: "resume" } : { left: "missing" };
    case "address-line1": return say(address.line1, "private");
    case "address-line2": return say(address.line2, "private");
    case "city": return say(address.city, "private");
    case "state": return say(address.state, "private", stateMatchers(address.state));
    case "zip": return say(address.zip, "private");
    case "county": return say(address.county, "private");
    case "country":
      return say(address.country, "private", [
        exactly(address.country),
        ...(/^(united states|usa?)$/i.test(address.country.trim()) ? [/^\s*(united states|u\.?s\.?a?\.?)(\s|$|\()/i] : []),
      ]);
    case "date-of-birth": {
      const [y, m, d] = privateDetails.dateOfBirth.split("-");
      return say(y && m && d ? `${m}/${d}/${y}` : "", "private");
    }
    case "ssn-last4": return say(privateDetails.ssnLast4, "private");
    case "adult": {
      const age = ageOn(privateDetails.dateOfBirth, facts.today);
      return age === null ? { left: "missing" } : yesNo(age >= 18, "private");
    }
    case "age": {
      const age = ageOn(privateDetails.dateOfBirth, facts.today);
      if (age === null) return { left: "missing" };
      if (field.options.length === 0) return say(String(age), "private");
      const group = ageGroupFor(age, field.options.map((o) => o.label));
      return group === null ? { left: "no-option" } : say(group, "private");
    }
    case "work-authorized":
    case "needs-sponsorship": {
      if (!inUs) return { left: "depends-on-country" };
      const status = workAuthorization(answers.workAuthorization);
      if (!status) return declined(sourceOf("workAuthorization"));
      return yesNo(kind === "work-authorized" ? status.authorized : status.needsSponsorship, sourceOf("workAuthorization"));
    }
    case "relocate": return choice("relocate");
    case "notice-period": return say(answers.noticePeriod, sourceOf("noticePeriod"));
    case "salary": return say(answerText("salaryExpectation", answers.salaryExpectation), sourceOf("salaryExpectation"));
    case "pronouns": return choice("pronouns");
    case "gender": return choice("gender");
    case "hispanic": return choice("hispanicLatino");
    case "race": return choice("race");
    case "veteran": return choice("veteran");
    case "disability": return choice("disability");
    case "transgender": return choice("transgender");
    case "sexual-orientation": return choice("sexualOrientation");
    case "heard-about": return say("Company career page", "fixed", HEARD_ABOUT);
    case "knows-employee":
    case "interviewed-before":
    case "non-compete":
      return yesNo(false, "fixed");
    case "cover-letter": return { left: "unknown" };
    case "consent": return agree(field);
    case "lgbtq": {
      const source = sourceOf("sexualOrientation", "transgender");
      if (answers.sexualOrientation === "decline" || answers.transgender === "decline") return declined(source);
      return yesNo(answers.sexualOrientation !== "heterosexual" || answers.transgender === "yes", source);
    }
  }
}

/** Whole years from a YYYY-MM-DD birth date to today, or null when there is no valid date. */
function ageOn(dateOfBirth: string, today: Date): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateOfBirth);
  if (!match) return null;
  const [, y, m, d] = match.map(Number) as [number, number, number, number];
  const birthdayPassed = today.getMonth() + 1 > m || (today.getMonth() + 1 === m && today.getDate() >= d);
  return today.getFullYear() - y - (birthdayPassed ? 0 : 1);
}

/**
 * The ages an option like "25-34", "30~40", "35 to 44", "25 through 34", "Under 25", "Under the age of 25", "45+",
 * "40 or older" or "18 years of age or older" covers, both ends included.
 */
function ageRange(label: string): [number, number] | null {
  const range = /(\d+)\s*(?:-|–|—|~|to|through|thru)\s*(\d+)/i.exec(label);
  if (range) return [Number(range[1]), Number(range[2])];
  const below = /\b(?:under|below|less than|younger than)\s*(?:the age of\s*)?(\d+)|<\s*(\d+)/i.exec(label);
  if (below) return [0, Number(below[1] ?? below[2]) - 1];
  const fromOn = /(\d+)\s*(?:\+|(?:years? )?(?:of age )?(?:or|and) (?:older|over|above|up))/i.exec(label);
  if (fromOn) return [Number(fromOn[1]), Infinity];
  const over = /\b(?:over|older than|above)\s*(?:the age of\s*)?(\d+)|>\s*(\d+)/i.exec(label);
  if (over) return [Number(over[1] ?? over[2]) + 1, Infinity];
  return null;
}

/** The option whose range holds the age; when two ranges share an end ("20~30", "30~40"), the one that starts there. */
function ageGroupFor(age: number, labels: string[]): string | null {
  let best: { label: string; from: number } | null = null;
  for (const label of labels) {
    const range = ageRange(label);
    if (range && range[0] <= age && age <= range[1] && (!best || range[0] > best.from)) best = { label, from: range[0] };
  }
  return best?.label ?? null;
}

/** Puts what the profile says into the field: text as it is, choices as the form's own option. */
function fit(field: FormField, kind: FieldKind, intent: Intent): FieldAnswer {
  const left = (reason: LeftReason): FieldAnswer => ({ fieldId: field.id, status: "left", kind, reason });
  if ("left" in intent) return left(intent.left);
  const answered = (value: FieldValue, shown: string): FieldAnswer => ({
    fieldId: field.id,
    status: "answered",
    kind,
    source: intent.source,
    value,
    shown,
  });
  if ("file" in intent) return field.type === "file" ? answered({ type: "file", file: "resume" }, intent.fileName) : left("wrong-type");
  switch (field.type) {
    case "text":
    case "textarea":
      return answered({ type: "text", text: intent.said }, intent.said);
    case "single-select":
    case "multi-select": {
      if (intent.all && field.type === "multi-select") {
        const chosen = field.options.filter((o) => intent.matchers.some((m) => m.test(o.label)));
        if (chosen.length) return answered({ type: "options", values: chosen.map((o) => o.value) }, chosen.map((o) => o.label.trim()).join(", "));
      }
      for (const matcher of intent.matchers) {
        const option = field.options.find((o) => matcher.test(o.label));
        if (option) return answered({ type: "options", values: [option.value] }, option.label.trim());
      }
      return left("no-option");
    }
    default:
      return left("wrong-type");
  }
}

/** Answers every question the profile and the answers can, and says why each other one is left. */
export function answerFields(posting: JobPosting, facts: AnswerFacts): FieldAnswer[] {
  return posting.fields.map((field) => {
    const kind = fieldKind(field);
    if (!kind) return { fieldId: field.id, status: "left", kind: null, reason: "unknown" };
    return fit(field, kind, intentFor(kind, field, posting, facts));
  });
}
