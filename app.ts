import { readFile } from "node:fs/promises";
import { zValidator } from "@hono/zod-validator";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { createMiddleware } from "hono/factory";
import { z } from "zod";
import { answerOverridesSchema, answersSchema } from "../core/answers/answers";
import type { AnswersStore } from "../core/answers/store";
import type { AiKey } from "../core/ai/key";
import type { BrowserManager } from "../core/browser/manager";
import { AVATAR_COLORS } from "../core/profiles/avatar";
import { streamSSE } from "hono/streaming";
import { profileDetailsSchema } from "../core/profiles/details";
import { privateDetailsSchema } from "../core/profiles/private";
import { MIN_QUERY, SEARCHED_FIELDS, type AddressSuggestion, type Near, type SearchedField } from "../core/profiles/address-search";
import type { Profile, ProfileInputError } from "../core/profiles/profile";
import type { ProfileStore } from "../core/profiles/store";
import { answerFields, type AnswerFacts, type FieldAnswer } from "../core/apply/answer";
import type { WriteEvent, WriteInput } from "../core/apply/write";
import { fillPlan, type FillFiles, type FillResult, type FillStep } from "../core/apply/plan";
import type { Page } from "playwright";
import type { JobPosting, ReadJobError } from "../core/jobs/posting";
import type { JobStore } from "../core/jobs/store";
import type { Result } from "../core/result";
import type { ReadEvent } from "../core/resume/parse";
import { pdfText } from "../core/resume/pdf";
import { finishJob, prepareJob, type Prepared } from "../core/batch/apply";
import { BATCH_MODES, createBatchRunner, type BatchItem } from "../core/batch/runner";
import { cleanUrls } from "../core/batch/urls";
import { err } from "../core/result";
import type { SubmitOutcome } from "../core/submit/flow";
import { GMAIL } from "../core/mail/gmail";

/** A batch's AI call that takes longer than this has stalled; the job fails and the profile moves on. */
const BATCH_WRITE_MS = 5 * 60_000;

/** Partial details are sent at most this often; the final details always are. */
const PARTIAL_EVERY_MS = 100;

export type AppDeps = {
  /** The Anthropic key: the AI calls use it, the page sees only its last four characters. */
  aiKey: AiKey;
  profiles: ProfileStore;
  /** The common answers. */
  answers: AnswersStore;
  browsers: BrowserManager;
  /** Removes a profile's Chrome folder (logins, cookies). */
  deleteBrowserData: (profileId: string) => Promise<void>;
  /** Reads resume text into details as a stream. */
  readResume: (text: string, apiKey: string, signal: AbortSignal) => AsyncIterable<ReadEvent>;
  /** Reads a job posting and its questions from its URL. */
  readJob: (url: string) => Promise<Result<JobPosting, ReadJobError>>;
  jobs: JobStore;
  /** Writes the job analysis and the answers the rules leave from the profile's resume text, as a stream. */
  writeAnswers: (
    posting: JobPosting,
    ruleAnswers: FieldAnswer[],
    input: WriteInput,
    apiKey: string,
    signal: AbortSignal,
  ) => AsyncIterable<WriteEvent>;
  /** Fills the posting's form in the page and reads each field back; never submits. */
  fillForm: (page: Page, posting: JobPosting, steps: FillStep[], files: FillFiles) => AsyncIterable<FillResult>;
  /**
   * Sends the form filled in the page. An emailed code is read from the profile's Gmail, in a tab `openTab` gives;
   * `used` holds the codes entered before for that mailbox.
   */
  submitForm: (page: Page, mail: { openTab: () => Promise<Page>; address: string }, used: Set<string>, onCode: () => void) => Promise<SubmitOutcome>;
  /** The key of the job a URL points at, without reading it; null when PingPong can't apply through it. */
  jobKey: (url: URL) => string | null;
  /** Finds places for an address field matching typed text, with an outside service: only the text is sent. */
  searchAddresses: (query: string, options: { field: SearchedField; near: Near }) => Promise<Result<AddressSuggestion[], "unavailable">>;
};

const profileBody = z.object({
  details: profileDetailsSchema,
  color: z.enum(AVATAR_COLORS),
  privateDetails: privateDetailsSchema.optional(),
  answers: answerOverridesSchema.optional(),
});

const statusOf = (error: ProfileInputError | "not-found") =>
  error === "not-found" ? 404 : error === "name-taken" ? 409 : 400;
const resumeForm = z.object({ file: z.instanceof(File) });
const MAX_RESUME_BYTES = 10 * 1024 * 1024;
const resumeLimit = bodyLimit({
  maxSize: MAX_RESUME_BYTES,
  onError: (c) => c.json({ error: "too-large" as const }, 413),
});

const jobStatus = (error: ReadJobError) => (error === "not-found" ? 404 : error === "unavailable" ? 502 : 400);
const jobBody = z.object({ url: z.string().max(2000) });
const writeBody = jobBody.extend({ profileId: z.string().max(100) });

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
/** An error's message with the key cut out, in case a provider quotes it back. */
const safeMessage = (e: unknown, apiKey: string) => message(e).replaceAll(apiKey, "[key]");

const addressQuery = z.object({
  q: z.string().max(200),
  field: z.enum(SEARCHED_FIELDS),
  /** Where the profile's address already is, to list nearby places first. */
  state: z.string().max(100).optional(),
  country: z.string().max(100).optional(),
});

const MAX_BATCH = 200;
const cleanBody = z.object({ text: z.string().max(MAX_BATCH * 2000) });
const batchBody = z.object({
  urls: z.array(z.string().max(2000)).min(1).max(MAX_BATCH),
  profileIds: z.array(z.string().max(100)).min(1).max(50),
  mode: z.enum(BATCH_MODES),
});

const keyBody = z.object({ key: z.string().trim().min(1).max(500) });
const keyStatus = (error: "rejected" | "unreachable" | "from-env") =>
  error === "rejected" ? 400 : error === "unreachable" ? 502 : 409;

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

/**
 * Refuses requests from other websites open in the same browser: the server listens on this machine,
 * so any page could otherwise post to it, for example to swap in its own key. A request must address
 * this machine by name (against DNS rebinding), and a change must come from a page on the same origin.
 */
const sameOriginOnly = createMiddleware(async (c, next) => {
  const url = new URL(c.req.url);
  const origin = c.req.header("origin");
  if (!LOCAL_HOSTS.has(url.hostname) || (c.req.method !== "GET" && origin && origin !== url.origin))
    return c.json({ error: "forbidden" as const }, 403);
  await next();
});

export function createApp({ aiKey, profiles, answers, browsers, deleteBrowserData, readResume, readJob, jobs, writeAnswers, fillForm, submitForm, jobKey, searchAddresses }: AppDeps) {
  /**
   * The resume as the AI reads it: the PDF's text, or, when there is no readable PDF, the profile's details
   * without email and phone. Never private details.
   */
  async function resumeText(profile: Profile): Promise<string> {
    if (profile.resume) {
      const text = await readFile(profiles.resumePath(profile.id))
        .then((bytes) => pdfText(new Uint8Array(bytes)))
        .catch(() => null);
      if (text?.ok && text.value.trim()) return text.value;
    }
    const { email: _email, phone: _phone, ...personal } = profile.details.personal;
    return JSON.stringify({ ...profile.details, personal }, null, 1);
  }

  const filesFor = (profile: Profile): FillFiles => ({
    resume: profile.resume ? { path: profiles.resumePath(profile.id), fileName: profile.resume.fileName } : null,
    country: profile.privateDetails.address.country || "United States",
  });

  /** Writes the answers the rules leave and saves them; throws when the AI is off or fails. */
  async function writeAndSave(posting: JobPosting, profile: Profile, ruleAnswers: FieldAnswer[], today: Date) {
    const apiKey = await aiKey.key();
    if (!apiKey) throw new Error("The AI isn't set up: add the Anthropic key.");
    const resume = await resumeText(profile);
    try {
      for await (const event of writeAnswers(posting, ruleAnswers, { resume, today }, apiKey, AbortSignal.timeout(BATCH_WRITE_MS))) {
        if (event.type !== "done") continue;
        await jobs.saveWritten(posting, profile.id, { analysis: event.analysis, coverLetter: event.coverLetter, answers: event.answers });
        return event.answers;
      }
    } catch (e) {
      throw new Error(safeMessage(e, apiKey));
    }
    throw new Error("The AI gave no answers.");
  }

  /** The emailed codes entered for each profile, so a code is never entered twice. */
  const usedCodes = new Map<string, Set<string>>();

  // Each form is filled in a tab of the profile's Chrome. Review leaves it open; auto sends a ready one and closes its tab.
  const batch = createBatchRunner<Prepared>({
    read: readJob,
    async prepare(posting, profileId, onStage, stopped) {
      const profile = await profiles.get(profileId);
      if (!profile) return err({ error: "not-found" as const });
      const facts: AnswerFacts = { profile, common: await answers.get(), today: new Date() };
      return prepareJob(
        posting,
        {
          ruleAnswers: (posting) => answerFields(posting, facts),
          savedWritten: async (posting) => (await jobs.getWritten(posting.key, profile.id))?.answers ?? null,
          write: (posting, ruleAnswers) => writeAndSave(posting, profile, ruleAnswers, facts.today),
          submittedBefore: (posting) => jobs.getSubmitted(posting.key, profile.id),
        },
        onStage,
        stopped,
      );
    },
    async finish(prepared, profileId, onStage, mode) {
      const profile = await profiles.get(profileId);
      if (!profile) return err({ error: "not-found" as const });
      let page: Page | null = null;
      return finishJob(
        prepared,
        {
          fill: async function* (posting, steps) {
            page = await browsers.newPage(profile.id);
            yield* fillForm(page, posting, steps, filesFor(profile));
          },
          saveReport: async (posting, report) => void (await jobs.saveReport(posting, profile.id, report)),
          async submit(_posting, onCode) {
            if (!page) throw new Error("The form's tab is gone");
            const used = usedCodes.get(profile.id) ?? new Set<string>();
            usedCodes.set(profile.id, used);
            const mail = { openTab: () => browsers.newPage(profile.id), address: profile.details.personal.email };
            const sent = await submitForm(page, mail, used, onCode);
            if (sent.submitted) await page.close().catch(() => {});
            return sent;
          },
          saveSubmitted: async (posting, sent) =>
            void (await jobs.saveSubmitted(posting, profile.id, { submitted: sent.submitted, detail: sent.submitted ? sent.confirmation : sent.detail })),
        },
        onStage,
        mode,
      );
    },
  });

  const view = (profile: Profile) => ({ ...profile, browserOpen: browsers.isOpen(profile.id) });

  return new Hono()
    .basePath("/api")
    .use(sameOriginOnly)
    .get("/ai", async (c) => c.json(await aiKey.status()))
    .put("/ai/key", zValidator("json", keyBody), async (c) => {
      const result = await aiKey.save(c.req.valid("json").key);
      if (!result.ok) return c.json({ error: result.error }, keyStatus(result.error));
      return c.json(result.value);
    })
    .delete("/ai/key", async (c) => {
      const result = await aiKey.remove();
      if (!result.ok) return c.json({ error: result.error }, keyStatus(result.error));
      return c.json(result.value);
    })
    .get("/address-search", zValidator("query", addressQuery), async (c) => {
      const { q, field, state, country } = c.req.valid("query");
      const query = q.trim();
      if (query.length < MIN_QUERY) return c.json([] as AddressSuggestion[]);
      const result = await searchAddresses(query, { field, near: { state, country } });
      if (!result.ok) return c.json({ error: result.error }, 502);
      return c.json(result.value);
    })
    .get("/answers", async (c) => c.json(await answers.get()))
    .put("/answers", zValidator("json", answersSchema), async (c) => c.json(await answers.save(c.req.valid("json"))))
    .post("/jobs/read", zValidator("json", jobBody), async (c) => {
      const result = await readJob(c.req.valid("json").url);
      if (!result.ok) return c.json({ error: result.error }, jobStatus(result.error));
      return c.json(result.value);
    })
    .get("/jobs/:key/report/:profileId", async (c) => {
      const saved = await jobs.getReport(c.req.param("key"), c.req.param("profileId"));
      if (!saved) return c.json({ error: "not-found" as const }, 404);
      return c.json(saved);
    })
    /**
     * Opens the form in the profile's Chrome and fills it with the profile's and the AI's answers.
     * Server-sent events: "field" with each field's result, then "done" with the saved report, or "error".
     * Never submits; the tab stays open.
     */
    .post("/jobs/fill", zValidator("json", writeBody), async (c) => {
      const { url, profileId } = c.req.valid("json");
      const profile = await profiles.get(profileId);
      if (!profile) return c.json({ error: "not-found" as const }, 404);
      const job = await readJob(url);
      if (!job.ok) return c.json({ error: job.error }, jobStatus(job.error));
      const posting = job.value;
      const facts: AnswerFacts = { profile, common: await answers.get(), today: new Date() };
      const written = (await jobs.getWritten(posting.key, profile.id))?.answers ?? {};
      const plan = fillPlan(posting, answerFields(posting, facts), written);
      const files = filesFor(profile);
      let page: Page;
      try {
        page = await browsers.newPage(profile.id);
      } catch (e) {
        return c.json({ error: "browser-failed" as const, message: message(e) }, 500);
      }
      return streamSSE(c, async (stream) => {
        const results = new Map<string, FillResult>();
        try {
          for await (const result of fillForm(page, posting, plan.steps, files)) {
            results.set(result.fieldId, result);
            await stream.writeSSE({ event: "field", data: JSON.stringify(result) });
          }
          const report = await jobs.saveReport(posting, profile.id, { results: [...results.values()], skipped: plan.skipped });
          await stream.writeSSE({ event: "done", data: JSON.stringify(report) });
        } catch (e) {
          await stream.writeSSE({ event: "error", data: JSON.stringify({ error: "fill-failed", message: message(e) }) });
        }
      });
    })
    .get("/jobs/:key/written/:profileId", async (c) => {
      const saved = await jobs.getWritten(c.req.param("key"), c.req.param("profileId"));
      if (!saved) return c.json({ error: "not-found" as const }, 404);
      return c.json(saved);
    })
    /**
     * Server-sent events: "partial" with the answers so far, then "done" with the saved answers,
     * or "error" with { error, message }, in which case nothing is saved.
     */
    .post("/jobs/write", zValidator("json", writeBody), async (c) => {
      const apiKey = await aiKey.key();
      if (!apiKey) return c.json({ error: "ai-not-configured" as const }, 503);
      const { url, profileId } = c.req.valid("json");
      const profile = await profiles.get(profileId);
      if (!profile) return c.json({ error: "not-found" as const }, 404);
      const job = await readJob(url);
      if (!job.ok) return c.json({ error: job.error }, jobStatus(job.error));
      const posting = job.value;
      const facts: AnswerFacts = { profile, common: await answers.get(), today: new Date() };
      const ruleAnswers = answerFields(posting, facts);
      const resume = await resumeText(profile);
      return streamSSE(c, async (stream) => {
        const abort = new AbortController();
        stream.onAbort(() => abort.abort());
        let lastSent = 0;
        try {
          for await (const event of writeAnswers(posting, ruleAnswers, { resume, today: facts.today }, apiKey, abort.signal)) {
            if (event.type === "partial") {
              if (Date.now() - lastSent < PARTIAL_EVERY_MS) continue;
              lastSent = Date.now();
              await stream.writeSSE({ event: "partial", data: JSON.stringify({ analysis: event.analysis, coverLetter: event.coverLetter, answers: event.answers }) });
            } else {
              // A cancel keeps the answers saved before, even when it comes as the model finishes.
              if (abort.signal.aborted) return;
              const saved = await jobs.saveWritten(posting, profile.id, { analysis: event.analysis, coverLetter: event.coverLetter, answers: event.answers });
              await stream.writeSSE({ event: "done", data: JSON.stringify(saved) });
            }
          }
        } catch (e) {
          if (!abort.signal.aborted)
            await stream.writeSSE({ event: "error", data: JSON.stringify({ error: "write-failed", message: safeMessage(e, apiKey) }) });
        }
      });
    })
    .post("/batch/clean", zValidator("json", cleanBody), (c) => c.json(cleanUrls(c.req.valid("json").text, jobKey)))
    .get("/batch", (c) => c.json(batch.items()))
    /** Queues each job for each profile; the links are cleaned again here. */
    .post("/batch", zValidator("json", batchBody), async (c) => {
      const { urls, profileIds, mode } = c.req.valid("json");
      for (const id of profileIds) if (!(await profiles.get(id))) return c.json({ error: "not-found" as const }, 404);
      batch.add(cleanUrls(urls.join("\n"), jobKey).jobs, [...new Set(profileIds)], mode);
      return c.json(batch.items(), 202);
    })
    .post("/batch/stop", (c) => {
      batch.stop();
      return c.json(batch.items());
    })
    /** Server-sent events: "items" with the whole list, at once and after every change. */
    .get("/batch/events", (c) =>
      streamSSE(c, async (stream) => {
        const send = (items: BatchItem[]) => stream.writeSSE({ event: "items", data: JSON.stringify(items) }).catch(() => {});
        // Listen before the first send, so no change is missed and an early close still ends this.
        const closed = new Promise<void>((resolve) => stream.onAbort(resolve));
        const stop = batch.subscribe((items) => void send(items));
        try {
          await send(batch.items());
          if (!stream.aborted) await closed;
        } finally {
          stop();
        }
      }),
    )
    .get("/profiles", async (c) => c.json((await profiles.list()).map(view)))
    .post("/profiles", zValidator("json", profileBody), async (c) => {
      const result = await profiles.create(c.req.valid("json"));
      if (!result.ok) return c.json({ error: result.error }, statusOf(result.error));
      return c.json(view(result.value), 201);
    })
    .get("/profiles/:id", async (c) => {
      const profile = await profiles.get(c.req.param("id"));
      if (!profile) return c.json({ error: "not-found" as const }, 404);
      return c.json(view(profile));
    })
    .put("/profiles/:id", zValidator("json", profileBody), async (c) => {
      const result = await profiles.update(c.req.param("id"), c.req.valid("json"));
      if (!result.ok) return c.json({ error: result.error }, statusOf(result.error));
      return c.json(view(result.value));
    })
    .delete("/profiles/:id", async (c) => {
      const id = c.req.param("id");
      if (!(await profiles.get(id))) return c.json({ error: "not-found" as const }, 404);
      await browsers.close(id);
      await deleteBrowserData(id);
      await profiles.delete(id);
      return c.json({ deleted: id });
    })
    .post("/profiles/:id/browser", async (c) => {
      const profile = await profiles.get(c.req.param("id"));
      if (!profile) return c.json({ error: "not-found" as const }, 404);
      try {
        await browsers.open(profile.id);
      } catch (e) {
        return c.json({ error: "browser-failed" as const, message: message(e) }, 500);
      }
      return c.json(view(profile));
    })
    /** Opens Gmail in a tab of the profile's Chrome, for the person to sign in to: auto mode reads emailed codes there. */
    .post("/profiles/:id/gmail", async (c) => {
      const profile = await profiles.get(c.req.param("id"));
      if (!profile) return c.json({ error: "not-found" as const }, 404);
      try {
        const page = await browsers.newPage(profile.id);
        await page.goto(GMAIL, { waitUntil: "domcontentloaded" }).catch(() => {});
      } catch (e) {
        return c.json({ error: "browser-failed" as const, message: message(e) }, 500);
      }
      return c.json(view(profile));
    })
    .put("/profiles/:id/resume", resumeLimit, zValidator("form", resumeForm), async (c) => {
      const { file } = c.req.valid("form");
      const bytes = new Uint8Array(await file.arrayBuffer());
      if (!(await pdfText(bytes)).ok) return c.json({ error: "not-a-pdf" as const }, 400);
      const profile = await profiles.saveResume(c.req.param("id"), { fileName: file.name || "resume.pdf", bytes });
      if (!profile) return c.json({ error: "not-found" as const }, 404);
      return c.json(view(profile));
    })
    .get("/profiles/:id/resume", async (c) => {
      const profile = await profiles.get(c.req.param("id"));
      if (!profile?.resume) return c.json({ error: "not-found" as const }, 404);
      const bytes = await readFile(profiles.resumePath(profile.id));
      return c.body(bytes, 200, {
        "Content-Type": "application/pdf",
        "Content-Disposition": `inline; filename*=UTF-8''${encodeURIComponent(profile.resume.fileName)}`,
      });
    })
    /**
     * Server-sent events: "partial" with the details so far, then "done" with the checked details,
     * or "error" with { error, message }. Nothing is saved.
     */
    .post("/resume/read", resumeLimit, zValidator("form", resumeForm), async (c) => {
      const apiKey = await aiKey.key();
      if (!apiKey) return c.json({ error: "ai-not-configured" as const }, 503);
      const text = await pdfText(new Uint8Array(await c.req.valid("form").file.arrayBuffer()));
      if (!text.ok) return c.json({ error: text.error }, 400);
      return streamSSE(c, async (stream) => {
        const abort = new AbortController();
        stream.onAbort(() => abort.abort());
        let lastSent = 0;
        try {
          for await (const event of readResume(text.value, apiKey, abort.signal)) {
            if (event.type === "partial" && Date.now() - lastSent < PARTIAL_EVERY_MS) continue;
            lastSent = Date.now();
            await stream.writeSSE({ event: event.type, data: JSON.stringify(event.details) });
          }
        } catch (e) {
          if (!abort.signal.aborted)
            await stream.writeSSE({ event: "error", data: JSON.stringify({ error: "read-failed", message: safeMessage(e, apiKey) }) });
        }
      });
    });
}

export type AppType = ReturnType<typeof createApp>;
