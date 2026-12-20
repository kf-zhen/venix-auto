import { z } from "zod";

/**
 * Answers to the questions application forms ask beyond the resume (work authorization, EEO, relocation).
 * Each choice is a fixed value with a label; the answer rules find it among each form's options.
 */
export const ANSWER_CHOICES = {
  workAuthorization: {
    "us-citizen": "US citizen",
    "permanent-resident": "Permanent resident (green card)",
    h1b: "H-1B visa",
    opt: "F-1 OPT / STEM OPT",
    "needs-visa": "Needs a visa to work in the US",
    decline: "Decline to answer",
  },
  gender: { male: "Male", female: "Female", "non-binary": "Non-binary", decline: "Decline to answer" },
  pronouns: { "he-him": "He/Him", "she-her": "She/Her", "they-them": "They/Them", decline: "Decline to answer" },
  hispanicLatino: { no: "No", yes: "Yes", decline: "Decline to answer" },
  race: {
    "east-asian": "East Asian",
    "south-asian": "South Asian",
    "southeast-asian": "Southeast Asian",
    "american-indian": "American Indian or Alaska Native",
    black: "Black or African American",
    "pacific-islander": "Native Hawaiian or Other Pacific Islander",
    white: "White",
    "middle-eastern": "Middle Eastern or North African",
    "two-or-more": "Two or more races",
    decline: "Decline to answer",
  },
  veteran: {
    "not-veteran": "Not a veteran",
    "protected-veteran": "Protected veteran",
    veteran: "Veteran, not protected",
    decline: "Decline to answer",
  },
  disability: { no: "No disability", yes: "Has a disability", decline: "Decline to answer" },
  transgender: { no: "No", yes: "Yes", decline: "Decline to answer" },
  sexualOrientation: {
    heterosexual: "Heterosexual",
    gay: "Gay",
    lesbian: "Lesbian",
    bisexual: "Bisexual",
    asexual: "Asexual",
    queer: "Queer",
    decline: "Decline to answer",
  },
  relocate: { yes: "Yes", no: "No" },
} as const;

type Choices = typeof ANSWER_CHOICES;
export type ChoiceQuestion = keyof Choices;
export type Choice<Q extends ChoiceQuestion> = keyof Choices[Q] & string;

const choice = <Q extends ChoiceQuestion>(q: Q) =>
  z.enum(Object.keys(ANSWER_CHOICES[q]) as [Choice<Q>, ...Choice<Q>[]]);

export const answersSchema = z.object({
  workAuthorization: choice("workAuthorization"),
  gender: choice("gender"),
  pronouns: choice("pronouns"),
  hispanicLatino: choice("hispanicLatino"),
  race: choice("race"),
  veteran: choice("veteran"),
  disability: choice("disability"),
  transgender: choice("transgender"),
  sexualOrientation: choice("sexualOrientation"),
  relocate: choice("relocate"),
  /** As the person would type it, e.g. "2 weeks". */
  noticePeriod: z.string(),
  /** US dollars a year. */
  salaryExpectation: z.number().int().nonnegative(),
});

/** A profile's own answers; any question left out takes the common answer. */
export const answerOverridesSchema = answersSchema.partial();

export type Answers = z.infer<typeof answersSchema>;
export type AnswerOverrides = z.infer<typeof answerOverridesSchema>;

/** The common answers until they are changed in the app. */
export const DEFAULT_ANSWERS: Answers = {
  workAuthorization: "us-citizen",
  gender: "male",
  pronouns: "he-him",
  hispanicLatino: "no",
  race: "east-asian",
  veteran: "not-veteran",
  disability: "no",
  transgender: "no",
  sexualOrientation: "heterosexual",
  relocate: "yes",
  noticePeriod: "2 weeks",
  salaryExpectation: 150000,
};

export function effectiveAnswers(common: Answers, overrides: AnswerOverrides): Answers {
  const own = Object.fromEntries(Object.entries(overrides).filter(([, v]) => v !== undefined));
  return { ...common, ...own };
}

/** The two yes/no questions forms ask about work authorization; null when declining. */
export function workAuthorization(
  status: Answers["workAuthorization"],
): { authorized: boolean; needsSponsorship: boolean } | null {
  switch (status) {
    case "us-citizen":
    case "permanent-resident":
      return { authorized: true, needsSponsorship: false };
    case "h1b":
    case "opt":
      return { authorized: true, needsSponsorship: true };
    case "needs-visa":
      return { authorized: false, needsSponsorship: true };
    case "decline":
      return null;
  }
}

export const ANSWER_LABELS: Record<keyof Answers, string> = {
  workAuthorization: "Work authorization",
  gender: "Gender",
  pronouns: "Pronouns",
  hispanicLatino: "Hispanic or Latino",
  race: "Race / ethnicity",
  veteran: "Veteran status",
  disability: "Disability",
  transgender: "Transgender experience",
  sexualOrientation: "Sexual orientation",
  relocate: "Willing to relocate",
  noticePeriod: "Notice period",
  salaryExpectation: "Salary expectation (USD a year)",
};

export const isChoiceQuestion = (q: keyof Answers): q is ChoiceQuestion => q in ANSWER_CHOICES;

/** An answer as shown to the person. */
export function answerText<Q extends keyof Answers>(q: Q, value: Answers[Q]): string {
  if (isChoiceQuestion(q)) return (ANSWER_CHOICES[q] as Record<string, string>)[value as string] ?? String(value);
  if (typeof value === "number") return `$${value.toLocaleString("en-US")}`;
  return String(value);
}
