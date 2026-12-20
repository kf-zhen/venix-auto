import { describe, expect, it } from "vitest";
import { DEFAULT_ANSWERS, type AnswerOverrides } from "../answers/answers";
import type { FieldKind } from "../jobs/kinds";
import type { FieldType, FormField, JobPosting } from "../jobs/posting";
import { emptyExperience } from "../profiles/details";
import { named } from "../profiles/fixtures";
import { emptyPrivateDetails } from "../profiles/private";
import type { Profile } from "../profiles/profile";
import { answerFields, type FieldAnswer } from "./answer";

function profile(changes: { answers?: AnswerOverrides; resume?: boolean } = {}): Profile {
  const details = named("Alex Jordan Kim");
  details.personal = { ...details.personal, preferredFirstName: "AJ", email: "alex@example.com", linkedin: "linkedin.com/in/alexkim" };
  details.experience = [
    { ...emptyExperience(), company: "Old Co", title: "Engineer", period: { start: { year: 2018, month: 1 }, end: { year: 2021, month: 1 }, current: false } },
    { ...emptyExperience(), company: "Acme", title: "Senior Engineer", period: { start: { year: 2021, month: 2 }, end: null, current: true } },
  ];
  const privateDetails = emptyPrivateDetails();
  privateDetails.address = { ...privateDetails.address, line1: "1 Main St", city: "Springfield", state: "CA", zip: "90001" };
  privateDetails.dateOfBirth = "1990-07-04";
  return {
    id: "alex",
    avatar: { initials: "AK", color: "teal" },
    createdAt: "",
    updatedAt: "",
    resume: changes.resume === false ? null : { fileName: "alex.pdf", uploadedAt: "" },
    details,
    privateDetails,
    answers: changes.answers ?? {},
  };
}

let n = 0;
const field = (label: string, type: FieldType = "text", options: string[] = [], kind?: FieldKind): FormField => ({
  id: `f${++n}`,
  section: "application",
  label,
  description: "",
  required: true,
  type,
  options: options.map((o, i) => ({ label: o, value: String(i) })),
  ...(kind ? { kind } : {}),
});

const posting = (fields: FormField[], location = "San Francisco, CA"): JobPosting => ({
  key: "greenhouse-1",
  ats: "greenhouse",
  url: "https://job-boards.greenhouse.io/acme/jobs/1",
  formUrl: "https://job-boards.greenhouse.io/acme/jobs/1",
  title: "Engineer",
  company: "Acme",
  location,
  description: "",
  fields,
});

const TODAY = new Date("2026-12-18T12:00:00Z");
const answer = (f: FormField, p = profile(), location?: string): FieldAnswer =>
  answerFields(posting([f], location), { profile: p, common: DEFAULT_ANSWERS, today: TODAY })[0]!;
/** What would go into the form: the text, or the labels of the chosen options. */
const shown = (a: FieldAnswer) => (a.status === "answered" ? a.shown : `left: ${a.reason}`);
const YES_NO = ["Yes", "No"];

describe("answering a form from the profile", () => {
  it("given name, contact and job questions, then they come from the resume details, legal names in the name fields", () => {
    const answers = [
      field("First Name", "text", [], "first-name"),
      field("Last Name", "text", [], "last-name"),
      field("Preferred First Name"),
      field("Email", "text", [], "email"),
      field("LinkedIn Profile"),
      field("Current Company"),
      field("Current Title"),
    ].map((f) => answer(f));
    expect(answers.map(shown)).toEqual(["Alex", "Kim", "AJ", "alex@example.com", "linkedin.com/in/alexkim", "Acme", "Senior Engineer"]);
    expect(answers.every((a) => a.status === "answered" && a.source === "resume")).toBe(true);
  });

  it("given a location question, then the home city and state come first, since forms match them against a list of places", () => {
    const p = profile();
    p.details.personal.location = "San Francisco Bay Area";
    expect(shown(answer(field("Location", "text", [], "location"), p))).toBe("Springfield, CA");
    p.privateDetails.address.city = "";
    expect(shown(answer(field("Location", "text", [], "location"), p))).toBe("San Francisco Bay Area");
  });

  it("given a text question asking where the person will work from or is based, then it gets the home city and state", () => {
    const labels = [
      "Where will you be working from?",
      "Where are you currently based?",
      "Where are you located?",
      "What is your current location?",
      "Current Location",
      "Which city and state do you live in?",
      "Where do you plan to work from if hired?",
      "Please tell us where you are based.",
    ];
    for (const label of labels) expect(answer(field(label)), label).toMatchObject({ shown: "Springfield, CA", source: "private" });
    for (const label of ["Where do you currently work?", "Where do you see yourself in five years?"]) expect(shown(answer(field(label))), label).toBe("left: unknown");
  });

  it("given a question about where the person would prefer to work, then it is not answered with the home city", () => {
    for (const label of ["Where would you prefer to work from (remote, hybrid, or our NYC office)?", "What is your location preference?"])
      expect(shown(answer(field(label))), label).toBe("left: unknown");
  });

  it("given a where-do-you-live question that asks only for the state or country, then it gets just that", () => {
    expect(shown(answer(field("Where do you currently reside (state)?")))).toBe("CA");
    expect(shown(answer(field("Where do you live? (Country)")))).toBe("United States");
  });

  it("given a resume question, then the profile's resume file is attached, and it is missing when there is none", () => {
    const resume = field("Resume/CV", "file", [], "resume");
    expect(answer(resume)).toMatchObject({ status: "answered", value: { type: "file", file: "resume" } });
    expect(shown(answer(resume, profile({ resume: false })))).toBe("left: missing");
  });

  it("given address, state and birth date questions, then they come from private details, in the form's own options", () => {
    const answers = [
      field("Address"),
      field("What U.S State do you currently reside in?", "single-select", ["Arizona", "California", "Colorado"]),
      field("What is your current country of residence?", "single-select", ["Canada", "United States of America"]),
      field("Date of birth"),
      field("Are you at least 18 years of age?", "single-select", YES_NO),
    ].map((f) => answer(f));
    expect(answers.map(shown)).toEqual(["1 Main St", "California", "United States of America", "07/04/1990", "Yes"]);
    expect(answers.every((a) => a.status === "answered" && a.source === "private")).toBe(true);
  });

  it("given EEO questions, then the answers are translated into whatever options the form offers", () => {
    const eeo = [
      field("Race", "single-select", ["White", "Asian", "Two or More Races"], "race"),
      field("Race or Ethnicity", "multi-select", ["South Asian", "Southeast Asian", "East Asian", "White or European"]),
      field("Gender identity", "multi-select", ["Woman", "Man", "Non-binary"]),
      field("VeteranStatus", "single-select", ["I identify as one or more of the classifications of a protected veteran", "I am not a protected veteran"], "veteran"),
      field("Disability Status", "single-select", ["Yes, I have a disability", "No, I do not have a disability", "I don't wish to answer"]),
      field("Do you identify as part of the LGBTQ+ community?", "single-select", ["Yes", "No", "I don't wish to answer"]),
    ];
    expect(eeo.map((f) => shown(answer(f)))).toEqual(["Asian", "East Asian", "Man", "I am not a protected veteran", "No, I do not have a disability", "No"]);
    const declining = profile({ answers: { gender: "decline" } });
    expect(answer(field("Gender", "single-select", ["Male", "Female", "I don't wish to answer"], "gender"), declining)).toMatchObject({
      status: "answered",
      shown: "I don't wish to answer",
      source: "profile",
    });
    const noDisability = profile({ answers: { disability: "decline" } });
    expect(shown(answer(field("Disability Status", "single-select", ["Yes", "No", "I do not want to answer"]), noDisability))).toBe("I do not want to answer");
  });

  it("given the profile's other EEO answers, then each is found among the form's options", () => {
    const p = profile({ answers: { pronouns: "she-her", hispanicLatino: "yes", sexualOrientation: "bisexual", transgender: "yes", race: "middle-eastern" } });
    const fields = [
      field("Pronouns", "single-select", ["He/Him", "She/Her", "They/Them"]),
      field("Are you Hispanic/Latino?", "single-select", ["Yes", "No", "Decline To Self Identify"]),
      field("How would you describe your sexual orientation?", "single-select", ["Heterosexual", "Gay", "Bisexual"]),
      field("Do you identify as transgender?", "single-select", YES_NO),
      field("Race", "single-select", ["Asian", "White", "Black or African American"], "race"),
      field("Do you identify as part of the LGBTQ+ community?", "single-select", ["Yes", "No", "I don't wish to answer"]),
    ];
    expect(fields.map((f) => shown(answer(f, p)))).toEqual(["She/Her", "Yes", "Bisexual", "Yes", "White", "Yes"]);
    const declining = profile({ answers: { sexualOrientation: "decline" } });
    expect(shown(answer(fields[5]!, declining))).toBe("I don't wish to answer");
  });

  it("given salary and notice period questions, then they come from the answers as text", () => {
    expect(shown(answer(field("What are your salary expectations?")))).toBe("$150,000");
    expect(shown(answer(field("What is your notice period?")))).toBe("2 weeks");
    expect(shown(answer(field("Desired compensation"), profile({ answers: { salaryExpectation: 210000 } })))).toBe("$210,000");
  });

  it("given work authorization questions for a US job, or naming the US, then they follow the work authorization answer", () => {
    const authorized = field("Are you legally authorized to work in the country in which you are applying?", "single-select", YES_NO);
    const sponsorship = field("Will you now or in the future require visa sponsorship?", "single-select", YES_NO);
    expect([authorized, sponsorship].map((f) => shown(answer(f)))).toEqual(["Yes", "No"]);
    const onH1b = profile({ answers: { workAuthorization: "h1b" } });
    expect(shown(answer(sponsorship, onH1b))).toBe("Yes");
    expect(answer(authorized)).toMatchObject({ source: "common" });
  });

  it("given work authorization questions for a job outside the US, then they are left, unless the question names the US", () => {
    const authorized = field("Are you legally authorized to work in the country in which you are applying?", "single-select", YES_NO);
    expect(shown(answer(authorized, profile(), "London, United Kingdom"))).toBe("left: depends-on-country");
    const namesUs = field("Are you authorized to work in the United States?", "single-select", YES_NO);
    expect(shown(answer(namesUs, profile(), "London, United Kingdom"))).toBe("Yes");
  });

  it("given a remote job that names no country, then work authorization follows where the profile lives", () => {
    const sponsorship = field("Will you now or in the future require employment visa sponsorship?", "single-select", YES_NO);
    const livingIn = (country: string) => {
      const p = profile();
      p.privateDetails.address.country = country;
      return p;
    };
    expect(["Remote", "Remote - Anywhere", "Remote (Worldwide)"].map((where) => shown(answer(sponsorship, livingIn("United States"), where)))).toEqual(["No", "No", "No"]);
    expect(shown(answer(sponsorship, livingIn("Canada"), "Remote"))).toBe("left: depends-on-country");
    expect(shown(answer(sponsorship, livingIn("United States"), "Remote - United Kingdom"))).toBe("left: depends-on-country");
    expect(shown(answer(sponsorship, livingIn("United States"), "Remote or London"))).toBe("left: depends-on-country");
  });

  it("given 'how did you hear about us', then the career page comes first, then LinkedIn, then a search engine", () => {
    const heard = (options: string[]) => shown(answer(field("How did you hear about this job?", "single-select", options)));
    expect(heard(["Referral", "LinkedIn", "Company Careers Page", "Google"])).toBe("Company Careers Page");
    expect(heard(["Referral", "Google Search", "LinkedIn"])).toBe("LinkedIn");
    expect(heard(["Referral", "Indeed", "Search engine (Google, Bing)"])).toBe("Search engine (Google, Bing)");
    expect(heard(["Referral", "Indeed"])).toBe("left: no-option");
    expect(heard(["Career Fair", "Job site (Indeed, Glassdoor)", "LinkedIn", "Company Website"])).toBe("Company Website");
    expect(heard(["Career Fair", "Job site (Indeed, Glassdoor)", "LinkedIn"])).toBe("LinkedIn");
    expect(answer(field("How did you hear about us?"))).toMatchObject({ status: "answered", shown: "Company career page", source: "fixed" });
  });

  it("given 'do you know anyone here', 'were you referred', 'have you interviewed here before' or a non-compete, then the answer is No", () => {
    const labels = [
      "Do you know anyone who currently works at Acme?",
      "Were you referred by an Acme employee?",
      "Do you have any friends or relatives working at Acme?",
      "Have you interviewed at Acme before?",
      "Have you previously interviewed with us?",
      "Are you subject to a non-compete agreement?",
      "Do you have any non-compete or non-solicitation obligations that would restrict you?",
    ];
    for (const label of labels) expect(answer(field(label, "single-select", YES_NO)), label).toMatchObject({ shown: "No", source: "fixed" });
  });

  it("given an over-18 or age question, then the age comes from the birth date, and with no birth date it is left", () => {
    // Born 1990-07-04, so 36 on TODAY (2026-12-18).
    for (const label of ["Are you over the age of 18?", "Are you 18 years or older?"]) expect(shown(answer(field(label, "single-select", YES_NO))), label).toBe("Yes");
    expect(shown(answer(field("Age")))).toBe("36");
    expect(shown(answer(field("What is your age range?", "single-select", ["Under 25", "25~30", "30~40", "40 or older"])))).toBe("30~40");
    expect(shown(answer(field("Age group", "single-select", ["18-24", "25 - 34", "35 to 44", "45+"])))).toBe("35 to 44");
    const noBirthDate = profile();
    noBirthDate.privateDetails.dateOfBirth = "";
    expect(shown(answer(field("Are you over the age of 18?", "single-select", YES_NO), noBirthDate))).toBe("left: missing");
    expect(shown(answer(field("Age"), noBirthDate))).toBe("left: missing");
  });

  it("given someone under 18, or whose birthday hasn't come yet this year, then the age counts only full years", () => {
    const bornOn = (dateOfBirth: string) => {
      const p = profile();
      p.privateDetails.dateOfBirth = dateOfBirth;
      return p;
    };
    const over18 = field("Are you at least 18 years of age?", "single-select", YES_NO);
    // TODAY is 2026-12-18.
    expect(shown(answer(over18, bornOn("2008-12-19")))).toBe("No");
    expect(shown(answer(over18, bornOn("2008-12-18")))).toBe("Yes");
    expect(shown(answer(field("Age"), bornOn("1990-12-25")))).toBe("35");
  });

  it("given age groups whose ends touch, then an age on the boundary picks the group it starts", () => {
    const thirty = profile();
    thirty.privateDetails.dateOfBirth = "1996-01-01";
    expect(shown(answer(field("Age group", "single-select", ["20~30", "30~40", "40~50"]), thirty))).toBe("30~40");
    expect(shown(answer(field("Age group", "single-select", ["Under 30", "30 and over"]), thirty))).toBe("30 and over");
  });

  it("given age groups worded with 'the age of', 'years of age' or 'through', then the group holding the age is picked", () => {
    // 36 on TODAY.
    const group = (options: string[]) => shown(answer(field("Age group", "single-select", options)));
    expect(group(["Under the age of 30", "30 through 39", "40 years of age or older"])).toBe("30 through 39");
    expect(group(["Under the age of 40", "Over the age of 40"])).toBe("Under the age of 40");
    expect(group(["Under the age of 18", "18 years of age or older"])).toBe("18 years of age or older");
    expect(group(["Under 30", "Over the age of 30"])).toBe("Over the age of 30");
    expect(group(["18 - 24 years", "25 through 34 years", "35 through 44 years"])).toBe("35 through 44 years");
  });

  it("given a question nothing recognises, a known question the profile has no answer for, or no option that fits, then it is left with that reason", () => {
    expect(shown(answer(field("Why Acme?", "textarea")))).toBe("left: unknown");
    expect(shown(answer(field("GitHub profile")))).toBe("left: missing");
    expect(shown(answer(field("Pronouns", "single-select", ["Prefer to self-describe"])))).toBe("left: no-option");
    expect(shown(answer(field("Agreement to Arbitrate", "single-select", ["I agree", "I do not agree"])))).toBe("I agree");
  });

  it("given a consent or acknowledgement, then the option that agrees is ticked, and one that asks for typed words is left", () => {
    expect(shown(answer(field("Candidate AI Usage Attestation:", "single-select", YES_NO, "consent")))).toBe("Yes");
    expect(shown(answer(field("Privacy notice", "multi-select", ["I acknowledge the points above"], "consent")))).toBe("I acknowledge the points above");
    expect(shown(answer(field("Agreement to Arbitrate", "single-select", ["I do not agree", "I understand and agree to the terms"], "consent")))).toBe(
      "I understand and agree to the terms",
    );
    expect(shown(answer(field("Policy acknowledgement", "multi-select", ["Acknowledged"], "consent")))).toBe("Acknowledged");
    expect(shown(answer(field("Attestation: type your full name", "text", [], "consent")))).toBe("left: needs-you");
  });

  it("given a group of boxes that each agree, then all are ticked", () => {
    const group = field("Please review the points below", "multi-select", ["I have read the privacy notice", "I agree to arbitration", "I certify the information is accurate"], "consent");
    expect(shown(answer(group))).toBe("I have read the privacy notice, I agree to arbitration, I certify the information is accurate");
  });

  it("given a consent with no option that agrees, or an optional one only asking Yes or No, then it is left for the person, not the AI", () => {
    expect(shown(answer(field("Attestation", "single-select", ["True", "False"], "consent")))).toBe("left: needs-you");
    const optIn = { ...field("Do you consent to receive marketing texts from Acme?", "single-select", YES_NO, "consent"), required: false };
    expect(shown(answer(optIn))).toBe("left: needs-you");
    const optionalAgreement = { ...field("Privacy notice", "multi-select", ["I acknowledge the privacy notice"], "consent"), required: false };
    expect(shown(answer(optionalAgreement))).toBe("I acknowledge the privacy notice");
  });
});
