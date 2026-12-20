import { simulateReadableStream } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import { describe, expect, it } from "vitest";
import { DEFAULT_ANSWERS } from "../answers/answers";
import type { FieldType, FormField, JobPosting } from "../jobs/posting";
import { named } from "../profiles/fixtures";
import { emptyPrivateDetails } from "../profiles/private";
import { answerFields } from "./answer";
import { fieldsToWrite, writeAnswers, type WriteEvent } from "./write";

const USAGE = {
  inputTokens: { total: 1, noCache: 1, cacheRead: undefined, cacheWrite: undefined },
  outputTokens: { total: 1, text: 1, reasoning: undefined },
};

/** A model that writes the given JSON in small chunks, and gives the shortened answers asked for, in turn. */
function modelWriting(json: string, shortened: string[] = []) {
  const chunks = json.match(/.{1,10}/gs) ?? [];
  const shorter = [...shortened];
  return new MockLanguageModelV4({
    doGenerate: async () => ({
      content: [{ type: "text", text: shorter.shift() ?? "" }],
      finishReason: { unified: "stop", raw: undefined },
      usage: USAGE,
      warnings: [],
    }),
    doStream: async () => ({
      stream: simulateReadableStream({
        chunks: [
          { type: "text-start", id: "t" },
          ...chunks.map((delta) => ({ type: "text-delta" as const, id: "t", delta })),
          { type: "text-end", id: "t" },
          {
            type: "finish",
            finishReason: { unified: "stop", raw: undefined },
            usage: USAGE,
          },
        ],
      }),
    }),
  });
}

const field = (id: string, label: string, type: FieldType = "textarea", options: string[] = []): FormField => ({
  id,
  section: "application",
  label,
  description: "",
  required: true,
  type,
  options: options.map((o, i) => ({ label: o, value: `v${i}` })),
});

const posting: JobPosting = {
  key: "greenhouse-1",
  ats: "greenhouse",
  url: "https://job-boards.greenhouse.io/acme/jobs/1",
  formUrl: "https://job-boards.greenhouse.io/acme/jobs/1",
  title: "Robot Wrangler",
  company: "Acme",
  location: "San Francisco, CA",
  description: "Wrangle robots at planet scale.",
  fields: [
    field("first_name", "First Name", "text"),
    field("cover_letter", "Cover Letter", "file"),
    field("why", "Why Acme?"),
    field("before", "Do you have experience with Kubernetes?", "single-select", ["Yes", "No"]),
    { ...field("stack[]", "Which of these have you used?", "multi-select", ["Rust", "Go", "Zig"]), required: false },
    field("agree", "Agreement to Arbitrate", "single-select", ["I agree"]),
  ],
};

const PROMPT = "This talking is two categories at a high level. Step 1 — Strategic Analysis Summary. Step 2 — Cover letter.";
const RESUME = "Alex Kim. Staff Engineer at Robotics Inc, 2019 to now. Scaled fleets to 10,000 robots.";

const ruleAnswers = (p: JobPosting) => {
  const privateDetails = emptyPrivateDetails();
  return answerFields(p, { profile: { details: named("Alex Kim"), privateDetails, answers: {}, resume: null }, common: DEFAULT_ANSWERS, today: new Date("2026-12-19") });
};

async function write(json: string, p = posting, shortened: string[] = []) {
  const model = modelWriting(json, shortened);
  const events: WriteEvent[] = [];
  for await (const e of writeAnswers(p, ruleAnswers(p), { resume: RESUME, today: new Date("2026-12-19T12:00:00Z") }, { model, prompt: PROMPT })) events.push(e);
  return { events, model };
}

/** The model answers under plain keys, one per question in order, since field ids may hold characters schemas don't allow. */
const reply = {
  analysis: "Title: Robot Wrangler,\nCompany: Acme",
  coverLetter: "Dear Hiring Manager at Acme,\nI scale robot fleets.\nBest regards,\nAlex Kim",
  answers: { q0: "I build robots at planet scale.", q1: "No", q2: ["Rust", "Go"] },
};

describe("writing with the person's own prompt", () => {
  it("given questions left for the AI, then those are written, and consents and answered ones are not", () => {
    expect(fieldsToWrite(posting, ruleAnswers(posting)).map((x) => x.id)).toEqual(["cover_letter", "why", "before", "stack[]"]);
  });

  it("given work authorization for a job outside the US, then the person answers it, since the resume doesn't say", () => {
    const toronto = { ...posting, location: "Toronto, Canada", fields: [field("auth", "Are you legally authorized to work in the country in which you are applying?", "single-select", ["Yes", "No"])] };
    expect(fieldsToWrite(toronto, ruleAnswers(toronto))).toEqual([]);
  });

  it("given the prompt, then it is sent word for word with the resume, and the job description and the questions follow", async () => {
    const { model } = await write(JSON.stringify(reply));
    const [system, ...rest] = model.doStreamCalls[0]!.prompt;
    expect(system).toMatchObject({ role: "system" });
    expect(JSON.stringify(system)).toContain(JSON.stringify(PROMPT).slice(1, -1));
    expect(JSON.stringify(system)).toContain(RESUME);
    const user = JSON.stringify(rest);
    for (const sent of ["Wrangle robots at planet scale.", "Why Acme?", "Do you have experience with Kubernetes?", "Zig", "2026-12-19"]) expect(user).toContain(sent);
    expect(user).not.toContain("Cover Letter");
    // The rules' answers cost tokens and the model doesn't need them.
    expect(user).not.toContain("First Name");
  });

  it("given a question, then the model is told what kind of field it goes in and whether it is required", async () => {
    const { model } = await write(JSON.stringify(reply));
    const message = model.doStreamCalls[0]!.prompt[1]!;
    const text = message.role === "user" && message.content[0]?.type === "text" ? message.content[0].text : "";
    const questions: { question: string; required: boolean; answer: string }[] = JSON.parse(/<questions>([\s\S]*)<\/questions>/.exec(text)![1]!);
    const asked = Object.fromEntries(questions.map((q) => [q.question, q]));
    const kinds = ["Why Acme?", "Do you have experience with Kubernetes?", "Which of these have you used?"].map((q) => asked[q]?.answer);
    expect(new Set(kinds).size).toBe(3);
    expect(questions.map((q) => q.required)).toEqual(posting.fields.filter((f) => questions.some((q) => q.question === f.label)).map((f) => f.required));
    expect(asked["Which of these have you used?"]?.required).toBe(false);
  });

  it("while the model writes, then the analysis and answers so far come out; when done, the cover letter fills the cover letter field and choices are the form's own values", async () => {
    const { events } = await write(JSON.stringify(reply));
    const partials = events.filter((e) => e.type === "partial");
    expect(partials.length).toBeGreaterThan(1);
    expect(partials.some((e) => e.analysis.length > 0 && e.analysis.length < reply.analysis.length)).toBe(true);
    expect(events.at(-1)).toMatchObject({
      type: "done",
      analysis: reply.analysis,
      answers: {
        cover_letter: { status: "written", value: { type: "text", text: reply.coverLetter } },
        why: { status: "written", value: { type: "text", text: reply.answers.q0 } },
        before: { status: "written", value: { type: "options", values: ["v1"] } },
        "stack[]": { status: "written", value: { type: "options", values: ["v0", "v1"] }, shown: "Rust, Go" },
      },
    });
  });

  it("given a form with no questions left and no cover letter field, then only the analysis is written", async () => {
    const nameOnly = { ...posting, fields: [posting.fields[0]!] };
    const { events, model } = await write(JSON.stringify({ analysis: reply.analysis, answers: {} }), nameOnly);
    expect(model.doStreamCalls).toHaveLength(1);
    expect(JSON.stringify(model.doStreamCalls[0]!.responseFormat)).not.toContain("coverLetter");
    expect(events.at(-1)).toMatchObject({ type: "done", analysis: reply.analysis, coverLetter: "", answers: {} });
  });

  it("given a choice the model makes up, then writing fails rather than putting it in the form", async () => {
    await expect(write(JSON.stringify({ ...reply, answers: { ...reply.answers, q1: "Maybe" } }))).rejects.toThrow();
  });

  describe("given a box that takes only so many characters", () => {
    const limited = { ...posting, fields: posting.fields.map((f) => (f.id === "why" ? { ...f, type: "text" as const, maxLength: 40 } : f)) };

    it("then the model is told the limit, and a box without one has none", async () => {
      const { model } = await write(JSON.stringify(reply), limited);
      const message = model.doStreamCalls[0]!.prompt[1]!;
      const text = message.role === "user" && message.content[0]?.type === "text" ? message.content[0].text : "";
      const questions: Record<string, unknown>[] = JSON.parse(/<questions>([\s\S]*)<\/questions>/.exec(text)![1]!);
      const limits = questions.map((q) => Object.values(q).filter((v) => v === 40));
      expect(limits.filter((l) => l.length > 0)).toHaveLength(1);
      expect(limits[questions.findIndex((q) => q.question === "Why Acme?")]).toEqual([40]);
    });

    const tooLong = JSON.stringify({ ...reply, answers: { ...reply.answers, q0: "I build robots at planet scale, every day." } });
    const promptOf = (call: { prompt: { role: string; content: unknown }[] }) => JSON.stringify(call.prompt);

    it("then an answer that fits is written as it is, with no call to shorten it", async () => {
      const fits = await write(JSON.stringify({ ...reply, answers: { ...reply.answers, q0: "x".repeat(40) } }), limited);
      expect(fits.events.at(-1)).toMatchObject({ answers: { why: { status: "written", shown: "x".repeat(40) } } });
      expect(fits.model.doGenerateCalls).toHaveLength(0);
    });

    it("then a longer answer is sent back alone to be shortened, with the question, the draft and the limit, and nothing else is written again", async () => {
      const { events, model } = await write(tooLong, limited, ["I build robots at planet scale."]);
      expect(events.at(-1)).toMatchObject({ type: "done", coverLetter: reply.coverLetter, answers: { why: { status: "written", shown: "I build robots at planet scale." } } });
      expect(model.doStreamCalls).toHaveLength(1);
      expect(model.doGenerateCalls).toHaveLength(1);
      const sent = promptOf(model.doGenerateCalls[0]!);
      for (const part of ["Why Acme?", "I build robots at planet scale, every day.", "40"]) expect(sent).toContain(part);
      for (const part of [RESUME, PROMPT, posting.description, reply.coverLetter]) expect(sent).not.toContain(part);
    });

    it("then a shortened answer still too long is shortened again, up to three times, and then the person gets the shortest draft and the limit", async () => {
      const second = await write(tooLong, limited, ["x".repeat(41), "x".repeat(39)]);
      expect(second.events.at(-1)).toMatchObject({ answers: { why: { status: "written", shown: "x".repeat(39) } } });
      expect(second.model.doGenerateCalls).toHaveLength(2);
      expect(promptOf(second.model.doGenerateCalls[1]!)).toContain("x".repeat(41));

      const never = await write(tooLong, limited, ["x".repeat(45), "x".repeat(41), "x".repeat(44), "x".repeat(10)]);
      expect(never.model.doGenerateCalls).toHaveLength(3);
      expect(never.events.at(-1)).toMatchObject({ answers: { why: { status: "needs-you", tooLong: { draft: "x".repeat(41), max: 40 } } } });
    });

    it("then a failed call to shorten leaves that answer to the person and keeps everything else written", async () => {
      const model = modelWriting(tooLong);
      model.doGenerate = async () => {
        throw new Error("overloaded");
      };
      const events: WriteEvent[] = [];
      for await (const e of writeAnswers(limited, ruleAnswers(limited), { resume: RESUME, today: new Date("2026-12-19T12:00:00Z") }, { model, prompt: PROMPT }))
        events.push(e);
      expect(events.at(-1)).toMatchObject({
        type: "done",
        coverLetter: reply.coverLetter,
        answers: { why: { status: "needs-you", tooLong: { max: 40 } }, before: { status: "written" } },
      });
    });

    it("then shortening asks for an effort only when the writer has one, since not every model takes it", async () => {
      const { model } = await write(tooLong, limited, ["Short."]);
      expect(model.doGenerateCalls[0]!.providerOptions?.anthropic?.effort).toBeUndefined();
    });
  });

  it("given an empty final answer, then the question needs the person rather than looking unwritten", async () => {
    const { events } = await write(JSON.stringify({ ...reply, answers: { ...reply.answers, q0: "  " } }));
    expect(events.at(-1)).toMatchObject({ type: "done", answers: { why: { status: "needs-you" } } });
  });
});
