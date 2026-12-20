import { describe, expect, it } from "vitest";
import { acmeJob } from "./fixtures";
import { greenhousePosting } from "./posting";

const posting = (job: unknown = acmeJob()) => {
  const result = greenhousePosting(job, "acme");
  if (!result.ok) throw new Error(result.error);
  return result.value;
};

describe("a Greenhouse job as a posting", () => {
  it("given a job, then it has a key of its own, the title, company, location and the description as text", () => {
    const { key, title, company, location, description, url } = posting();
    expect({ key, title, company, location, url }).toEqual({
      key: "greenhouse-4012345",
      title: "Senior Robot Wrangler",
      company: "Acme Robotics",
      location: "Springfield, IL",
      url: "https://job-boards.greenhouse.io/acme/jobs/4012345",
    });
    expect(description).toBe("About Acme\n\nWe build robots & more.");
  });

  it("given application, location, EEO and demographic questions, then every visible one is listed in form order", () => {
    expect(posting().fields.map((f) => [f.section, f.id])).toEqual([
      ["application", "first_name"],
      ["application", "resume"],
      ["application", "question_801"],
      ["application", "question_802"],
      ["application", "location"],
      ["self-id", "veteran_status"],
      ["self-id", "demographic_901"],
    ]);
  });

  it("given a question, then its type, required flag, help text and choices come along", () => {
    const fields = posting().fields;
    expect(fields.find((f) => f.id === "question_801")).toEqual({
      id: "question_801",
      section: "application",
      label: "Are you open to relocation?",
      description: "Our office is in Springfield.",
      required: true,
      type: "single-select",
      options: [
        { label: "Yes", value: "1" },
        { label: "No", value: "0" },
      ],
    });
    expect(fields.find((f) => f.id === "resume")?.type).toBe("file");
    const race = fields.find((f) => f.id === "demographic_901");
    expect(race).toMatchObject({ type: "multi-select", required: true, options: [{ label: "Asian", value: "9011" }, { value: "9012" }] });
  });

  it("given a one-line box, then it takes at most 255 characters, as Greenhouse's page allows; a multi-line box has no limit", () => {
    const fields = posting().fields;
    expect(fields.find((f) => f.id === "first_name")?.maxLength).toBe(255);
    expect(fields.find((f) => f.id === "question_802")?.maxLength).toBeUndefined();
    expect(fields.find((f) => f.id === "question_801")?.maxLength).toBeUndefined();
  });

  it("given a job read from any link, then its form is the job board page", () => {
    const job = { ...acmeJob(), absolute_url: "https://careers.acme.com/jobs/4012345?gh_jid=4012345" };
    expect(posting(job).formUrl).toBe("https://job-boards.greenhouse.io/acme/jobs/4012345");
  });

  it("given Greenhouse's standard fields, then they are tagged with what they ask; custom questions are not", () => {
    const kinds = Object.fromEntries(posting().fields.map((f) => [f.id, f.kind]));
    expect(kinds).toMatchObject({ first_name: "first-name", resume: "resume", location: "location", veteran_status: "veteran" });
    expect(kinds.question_801).toBeUndefined();
  });

  it("given an EEO race question, then the Hispanic question the page asks first is there too, even though the API leaves it out", () => {
    const job = acmeJob();
    job.compliance[0]!.questions.push({
      label: "Race",
      required: false,
      fields: [{ name: "race", type: "multi_value_single_select", values: [{ label: "Asian", value: "2" }] }],
    });
    const ids = posting(job).fields.map((f) => f.id);
    expect(ids.indexOf("hispanic_ethnicity")).toBe(ids.indexOf("race") - 1);
    expect(posting(job).fields.find((f) => f.id === "hispanic_ethnicity")).toMatchObject({ kind: "hispanic", options: [{ label: "Yes" }, { label: "No" }, { label: "Decline To Self Identify" }] });
    expect(posting().fields.some((f) => f.id === "hispanic_ethnicity")).toBe(false);
  });

  it("given a field type Greenhouse adds later, then it is listed as unknown rather than dropped", () => {
    const job = acmeJob();
    job.questions.push({ label: "Pick a date", required: true, description: null, fields: [{ name: "question_803", type: "date_picker", values: [] }] });
    expect(posting(job).fields.at(4)).toMatchObject({ id: "question_803", type: "unknown" });
  });

  it("given something that isn't a Greenhouse job, or a job whose link isn't a web address, then it can't be read", () => {
    expect(greenhousePosting({ error: "nope" }, "acme")).toEqual({ ok: false, error: "unavailable" });
    expect(greenhousePosting({ ...acmeJob(), absolute_url: "javascript:alert(1)" }, "acme")).toEqual({ ok: false, error: "unavailable" });
  });
});
