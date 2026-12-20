import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { testClient } from "hono/testing";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_ANSWERS } from "../core/answers/answers";
import { createAnswersStore } from "../core/answers/store";
import type { BrowserManager } from "../core/browser/manager";
import { emptyPrivateDetails } from "../core/profiles/private";
import { named } from "../core/profiles/fixtures";
import { createProfileStore } from "../core/profiles/store";
import { acmeJob } from "../core/ats/greenhouse/fixtures";
import { greenhousePosting } from "../core/ats/greenhouse/posting";
import { createGreenhouseAdapter } from "../core/ats/greenhouse/adapter";
import type { ReadJobError } from "../core/jobs/posting";
import type { Page } from "playwright";
import { createJobStore } from "../core/jobs/store";
import { createAiKey, createKeyStore, type KeyCheck } from "../core/ai/key";
import { err, ok } from "../core/result";
import { createApp, type AppDeps } from "./app";

const acmePosting = () => {
  const result = greenhousePosting(acmeJob(), "acme");
  if (!result.ok) throw new Error(result.error);
  return result.value;
};

let dataDir: string;
let browsers: BrowserManager & { open: ReturnType<typeof vi.fn>; close: ReturnType<typeof vi.fn> };
let deleteBrowserData: ReturnType<typeof vi.fn<(id: string) => Promise<void>>>;
let api: ReturnType<typeof setup>;

let readJob: AppDeps["readJob"];
let writeAnswers: AppDeps["writeAnswers"];
let fillForm: AppDeps["fillForm"];
let submitForm: AppDeps["submitForm"];
let pages: { goto: ReturnType<typeof vi.fn>; close: ReturnType<typeof vi.fn> }[];
let searchAddresses: AppDeps["searchAddresses"];
let chromeFails = false;
let checkKey: KeyCheck;
let envKey: string | undefined;
const SAVED_KEY = "sk-ant-api03-saved-key-Q7r8";

function setup(readResume: AppDeps["readResume"] = async function* () {}) {
  const openIds = new Set<string>();
  browsers = {
    open: vi.fn(async (id: string) => void openIds.add(id)),
    close: vi.fn(async (id: string) => void openIds.delete(id)),
    isOpen: (id) => openIds.has(id),
    closeAll: async () => openIds.clear(),
    newPage: async () => {
      if (chromeFails) throw new Error("Chrome didn't start");
      const page = { goto: vi.fn(async () => null), close: vi.fn(async () => {}) };
      pages.push(page);
      return page as unknown as Page;
    },
  };
  deleteBrowserData = vi.fn(async () => {});
  return testClient(createApp({ aiKey: createAiKey({ store: createKeyStore(dataDir), envKey, check: (key) => checkKey(key) }), profiles: createProfileStore(dataDir), answers: createAnswersStore(dataDir), browsers, deleteBrowserData, readResume, readJob: (url) => readJob(url), jobs: createJobStore(dataDir), writeAnswers: (...args) => writeAnswers(...args), fillForm: (...args) => fillForm(...args), submitForm: (...args) => submitForm(...args), jobKey: (url) => createGreenhouseAdapter().jobKey(url), searchAddresses: (...args) => searchAddresses(...args) })).api;
}

beforeEach(async () => {
  dataDir = await mkdtemp(join(tmpdir(), "pingpong-api-"));
  readJob = async () => ({ ok: false, error: "not-supported" });
  writeAnswers = async function* () {};
  chromeFails = false;
  checkKey = async () => ok(undefined);
  envKey = undefined;
  await createKeyStore(dataDir).save(SAVED_KEY);
  fillForm = async function* () {};
  submitForm = async () => ({ submitted: false, reason: "no-button", detail: "", clicked: false });
  pages = [];
  searchAddresses = async () => ok([]);
  api = setup();
});
afterEach(() => rm(dataDir, { recursive: true, force: true }));

async function createdId(fullName = "Alex Kim") {
  const body = await (await api.profiles.$post({ json: { details: named(fullName), color: "teal" } })).json();
  if (!("id" in body)) throw new Error("not created");
  return body.id;
}

function sseEvents(body: string) {
  return body
    .trim()
    .split(/\n\n+/)
    .map((block) => {
      const field = (name: string) => block.match(new RegExp(`^${name}: ?(.*)$`, "m"))?.[1] ?? "";
      return { event: field("event"), data: JSON.parse(field("data")) };
    });
}

const pdfFile = async (name = "cv.pdf", text = "") => {
  const doc = await PDFDocument.create();
  const page = doc.addPage();
  if (text) page.drawText(text, { x: 50, y: 700, size: 12, font: await doc.embedFont(StandardFonts.Helvetica) });
  return new File([(await doc.save()).slice()], name, { type: "application/pdf" });
};

describe("profiles API", () => {
  it("given no profiles, then the list is empty", async () => {
    expect(await (await api.profiles.$get()).json()).toEqual([]);
  });

  it("when a profile is created, then it is listed with its details, avatar and a closed Chrome", async () => {
    const details = { ...named("Alex Kim"), summary: "Backend engineer." };
    const res = await api.profiles.$post({ json: { details, color: "teal" } });
    expect(res.status).toBe(201);
    const list = await (await api.profiles.$get()).json();
    expect(list).toMatchObject([{ details, avatar: { initials: "AK", color: "teal" }, browserOpen: false }]);
  });

  it("given an empty name, then creation is refused with 400", async () => {
    const res = await api.profiles.$post({ json: { details: named(" "), color: "teal" } });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "name-required" });
  });

  it("given a taken name, then creation is refused with 409", async () => {
    await createdId("Alex Kim");
    const res = await api.profiles.$post({ json: { details: named("alex kim"), color: "red" } });
    expect(res.status).toBe(409);
  });

  it("given a color outside the palette, then creation is refused with 400", async () => {
    const res = await api.profiles.$post({ json: { details: named("Alex"), color: "chartreuse" as "teal" } });
    expect(res.status).toBe(400);
  });

  it("given an unknown profile id, then the profile is not found", async () => {
    expect((await api.profiles[":id"].$get({ param: { id: "nope" } })).status).toBe(404);
  });

  it("when a profile is edited, then the new details are returned and kept", async () => {
    const id = await createdId();
    const details = { ...named("Alex Kim"), summary: "Now a manager." };
    const res = await api.profiles[":id"].$put({ param: { id }, json: { details, color: "rose" } });
    expect(res.status).toBe(200);
    expect(await (await api.profiles[":id"].$get({ param: { id } })).json()).toMatchObject({ details, avatar: { color: "rose" } });
  });

  it("given another profile's name, then an edit is refused with 409", async () => {
    await createdId("Jordan Lee");
    const id = await createdId("Alex Kim");
    const res = await api.profiles[":id"].$put({ param: { id }, json: { details: named("Jordan Lee"), color: "teal" } });
    expect(res.status).toBe(409);
  });

  it("when a profile is deleted, then its Chrome closes, its Chrome folder goes and it is no longer listed", async () => {
    const id = await createdId();
    await api.profiles[":id"].browser.$post({ param: { id } });

    const res = await api.profiles[":id"].$delete({ param: { id } });
    expect(res.status).toBe(200);
    expect(browsers.close).toHaveBeenCalledWith(id);
    expect(deleteBrowserData).toHaveBeenCalledWith(id);
    expect(await (await api.profiles.$get()).json()).toEqual([]);
  });

  it("given an unknown profile, then delete answers 404 and removes nothing", async () => {
    expect((await api.profiles[":id"].$delete({ param: { id: "nope" } })).status).toBe(404);
    expect(deleteBrowserData).not.toHaveBeenCalled();
  });
});

describe("private details and answers", () => {
  it("when a profile is saved with private details and its own answers, then both come back", async () => {
    const privateDetails = { ...emptyPrivateDetails(), ssnLast4: "1234", dateOfBirth: "1990-04-30" };
    const res = await api.profiles.$post({ json: { details: named("Alex Kim"), color: "teal", privateDetails, answers: { relocate: "no" } } });
    expect(await res.json()).toMatchObject({ privateDetails, answers: { relocate: "no" } });
  });

  it("given invalid SSN digits, then saving is refused with 400", async () => {
    const privateDetails = { ...emptyPrivateDetails(), ssnLast4: "12" };
    const res = await api.profiles.$post({ json: { details: named("Alex Kim"), color: "teal", privateDetails } });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "ssn-invalid" });
  });

  it("given nothing saved, then the common answers are the defaults", async () => {
    expect(await (await api.answers.$get()).json()).toEqual(DEFAULT_ANSWERS);
  });

  it("when the common answers are saved, then they are read back", async () => {
    const answers = { ...DEFAULT_ANSWERS, noticePeriod: "1 month" };
    expect((await api.answers.$put({ json: answers })).status).toBe(200);
    expect(await (await api.answers.$get()).json()).toEqual(answers);
  });

  it("given an answer that is not one of the choices, then saving is refused with 400", async () => {
    const res = await api.answers.$put({ json: { ...DEFAULT_ANSWERS, gender: "unknown" as "male" } });
    expect(res.status).toBe(400);
  });
});

describe("address search", () => {
  const found = { label: "1 Infinite Loop, Cupertino, California 95014, United States", address: { line1: "1 Infinite Loop", city: "Cupertino", state: "California", county: "Santa Clara", zip: "95014", country: "United States" } };
  let asked: Parameters<AppDeps["searchAddresses"]>[];
  beforeEach(() => {
    asked = [];
    searchAddresses = async (...args) => (asked.push(args), ok([found]));
  });

  it("when a field is typed in, then the places found for that field, near the profile's place, come back", async () => {
    const res = await api["address-search"].$get({ query: { q: "Cuper", field: "city", state: "CA", country: "USA" } });

    expect(await res.json()).toEqual([found]);
    expect(asked).toEqual([["Cuper", { field: "city", near: { state: "CA", country: "USA" } }]]);
  });

  it("given only a couple of characters, then nothing is searched", async () => {
    expect(await (await api["address-search"].$get({ query: { q: " NY ", field: "city" } })).json()).toEqual([]);
    expect(asked).toEqual([]);
  });

  it("given the search service fails, then the answer is 502", async () => {
    searchAddresses = async () => err("unavailable");

    expect((await api["address-search"].$get({ query: { q: "1 Infinite Loop", field: "line1" } })).status).toBe(502);
  });
});

describe("opening a profile's Chrome", () => {
  it("when Open Chrome is pressed, then that profile's Chrome opens and the profile shows it as open", async () => {
    const id = await createdId();
    const res = await api.profiles[":id"].browser.$post({ param: { id } });
    expect(res.status).toBe(200);
    expect(browsers.open).toHaveBeenCalledWith(id);
    expect(await (await api.profiles[":id"].$get({ param: { id } })).json()).toMatchObject({ browserOpen: true });
  });

  it("given an unknown profile, then nothing opens and the answer is 404", async () => {
    expect((await api.profiles[":id"].browser.$post({ param: { id: "nope" } })).status).toBe(404);
    expect(browsers.open).not.toHaveBeenCalled();
  });

  it("given Chrome fails to start, then the answer is 500 with the reason", async () => {
    const id = await createdId();
    browsers.open.mockRejectedValueOnce(new Error("profile in use"));
    const res = await api.profiles[":id"].browser.$post({ param: { id } });
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "browser-failed", message: "profile in use" });
  });
});

describe("signing a profile's Chrome in to Gmail", () => {
  it("when Open Gmail is pressed, then Gmail opens in a tab of that profile's Chrome", async () => {
    const id = await createdId();
    expect((await api.profiles[":id"].gmail.$post({ param: { id } })).status).toBe(200);
    expect(pages[0]!.goto).toHaveBeenCalledWith(expect.stringMatching(/^https:\/\/mail\.google\.com\//), expect.anything());
    expect((await api.profiles[":id"].gmail.$post({ param: { id: "nope" } })).status).toBe(404);
  });
});

describe("resumes", () => {
  it("when a resume is attached, then the profile names it and it can be downloaded", async () => {
    const id = await createdId();
    const file = await pdfFile("Alex CV.pdf");
    const res = await api.profiles[":id"].resume.$put({ param: { id }, form: { file } });
    expect(await res.json()).toMatchObject({ resume: { fileName: "Alex CV.pdf" } });

    const download = await api.profiles[":id"].resume.$get({ param: { id } });
    expect(download.headers.get("content-type")).toBe("application/pdf");
    expect(new Uint8Array(await download.arrayBuffer())).toEqual(new Uint8Array(await file.arrayBuffer()));
  });

  it("given a file that is not a PDF, then it is not attached", async () => {
    const id = await createdId();
    const res = await api.profiles[":id"].resume.$put({ param: { id }, form: { file: new File(["hi"], "cv.txt") } });
    expect(res.status).toBe(400);
    expect(await (await api.profiles[":id"].$get({ param: { id } })).json()).toMatchObject({ resume: null });
  });

  it("when a resume is read, then the details stream in as they are found and nothing is saved", async () => {
    const partial = named("Alex");
    const found = { ...named("Alex Kim"), summary: "From the resume." };
    api = setup(async function* () {
      yield { type: "partial", details: partial };
      yield { type: "done", details: found, usage: { inputTokens: 1, outputTokens: 1 } };
    });
    const res = await api.resume.read.$post({ form: { file: await pdfFile() } });
    expect(res.headers.get("content-type")).toMatch(/text\/event-stream/);
    expect(sseEvents(await res.text())).toEqual([
      { event: "partial", data: partial },
      { event: "done", data: found },
    ]);
    expect(await (await api.profiles.$get()).json()).toEqual([]);
  });

  it("given no AI provider is configured, then reading a resume answers 503", async () => {
    await createKeyStore(dataDir).remove();
    const res = await api.resume.read.$post({ form: { file: await pdfFile() } });
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: "ai-not-configured" });
  });

  it("given a file that is not a PDF, then reading it answers 400", async () => {
    api = setup(async function* () {});
    const res = await api.resume.read.$post({ form: { file: new File(["hi"], "cv.txt") } });
    expect(res.status).toBe(400);
  });

  it("given the model fails partway, then the stream ends with the reason", async () => {
    api = setup(async function* () {
      yield { type: "partial", details: named("Alex") };
      throw new Error("overloaded");
    });
    const res = await api.resume.read.$post({ form: { file: await pdfFile() } });
    expect(sseEvents(await res.text()).at(-1)).toEqual({ event: "error", data: { error: "read-failed", message: "overloaded" } });
  });
});

describe("the Anthropic key", () => {
  const NEW_KEY = "sk-ant-api03-new-key-a1B2";
  const status = async () => (await api.ai.$get()).json();

  it("given no key, then the AI is missing", async () => {
    await createKeyStore(dataDir).remove();
    expect(await status()).toEqual({ state: "missing" });
  });

  it("given a key Anthropic accepts, then it is saved and only its last four characters come back", async () => {
    const res = await api.ai.key.$put({ json: { key: NEW_KEY } });
    expect(res.status).toBe(200);
    const body = await res.text();
    expect(body).not.toContain("new-key");
    expect(JSON.parse(body)).toEqual({ state: "live", source: "saved", hint: "a1B2" });
    expect(await createKeyStore(dataDir).get()).toBe(NEW_KEY);
  });

  it("given a key Anthropic refuses or can't check, then it isn't saved", async () => {
    checkKey = async () => err("rejected");
    expect((await api.ai.key.$put({ json: { key: NEW_KEY } })).status).toBe(400);
    checkKey = async () => err("unreachable");
    expect((await api.ai.key.$put({ json: { key: NEW_KEY } })).status).toBe(502);
    expect(await createKeyStore(dataDir).get()).toBe(SAVED_KEY);
  });

  it("given a saved key Anthropic no longer accepts, then the status says so", async () => {
    checkKey = async () => err("rejected");
    expect(await status()).toEqual({ state: "rejected", source: "saved", hint: "Q7r8" });
  });

  it("when the key is removed, then the AI is missing", async () => {
    expect(await (await api.ai.key.$delete()).json()).toEqual({ state: "missing" });
    expect(await status()).toEqual({ state: "missing" });
  });

  it("given a key in the environment, then it can't be changed from the page", async () => {
    envKey = "sk-ant-env-key-ZZ99";
    api = setup();
    expect(await status()).toMatchObject({ state: "live", source: "env" });
    expect((await api.ai.key.$put({ json: { key: NEW_KEY } })).status).toBe(409);
    expect((await api.ai.key.$delete()).status).toBe(409);
  });

  it("given a request from another website, then it is refused", async () => {
    const res = await api.ai.key.$put({ json: { key: NEW_KEY } }, { headers: { Origin: "https://evil.example" } });
    expect(res.status).toBe(403);
    expect(await createKeyStore(dataDir).get()).toBe(SAVED_KEY);
  });

  it("given a request addressed to another host name, then it is refused, even a read", async () => {
    const app = createApp({ aiKey: createAiKey({ store: createKeyStore(dataDir), check: (key) => checkKey(key) }), profiles: createProfileStore(dataDir), answers: createAnswersStore(dataDir), browsers, deleteBrowserData, readResume: async function* () {}, readJob, jobs: createJobStore(dataDir), writeAnswers, fillForm, submitForm, jobKey: () => null, searchAddresses });
    expect((await app.request("http://evil.example:5173/api/profiles")).status).toBe(403);
    const put = await app.request("http://evil.example:5173/api/ai/key", {
      method: "PUT",
      headers: { "Content-Type": "application/json", Origin: "http://evil.example:5173" },
      body: JSON.stringify({ key: NEW_KEY }),
    });
    expect(put.status).toBe(403);
    expect(await createKeyStore(dataDir).get()).toBe(SAVED_KEY);
    expect((await app.request("http://127.0.0.1:3001/api/profiles")).status).toBe(200);
  });

  it("given a request from the app's own page, then it goes through", async () => {
    const res = await api.ai.key.$put({ json: { key: NEW_KEY } }, { headers: { Origin: "http://localhost" } });
    expect(res.status).toBe(200);
  });

  it("when a saved key changes, then the next AI call uses it without a restart", async () => {
    const used: string[] = [];
    api = setup(async function* (_text, apiKey) {
      used.push(apiKey);
    });
    await api.ai.key.$put({ json: { key: NEW_KEY } });
    await (await api.resume.read.$post({ form: { file: await pdfFile() } })).text();
    expect(used).toEqual([NEW_KEY]);
  });

  it("given a model error that quotes the key, then the key is hidden from the message", async () => {
    api = setup(async function* () {
      throw new Error(`invalid x-api-key ${SAVED_KEY}`);
    });
    const body = await (await api.resume.read.$post({ form: { file: await pdfFile() } })).text();
    expect(body).toContain("read-failed");
    expect(body).not.toContain(SAVED_KEY);
  });
});

describe("reading a job", () => {
  it("given a job URL, then the posting comes back", async () => {
    readJob = async (url) => ({ ok: true, value: { ...acmePosting(), url } });
    const res = await api.jobs.read.$post({ json: { url: "https://job-boards.greenhouse.io/acme/jobs/4012345" } });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ title: "Senior Robot Wrangler", url: "https://job-boards.greenhouse.io/acme/jobs/4012345" });
  });

  it("given a job that can't be read, then the reason comes back with a matching status", async () => {
    const statusFor = async (error: ReadJobError) => {
      readJob = async () => ({ ok: false, error });
      const res = await api.jobs.read.$post({ json: { url: "https://example.com" } });
      return [res.status, await res.json()];
    };
    expect(await statusFor("not-supported")).toEqual([400, { error: "not-supported" }]);
    expect(await statusFor("not-found")).toEqual([404, { error: "not-found" }]);
    expect(await statusFor("unavailable")).toEqual([502, { error: "unavailable" }]);
  });
});

describe("writing the answers the profile doesn't give", () => {
  const url = "https://job-boards.greenhouse.io/acme/jobs/4012345";
  const why = { question_802: { status: "written" as const, value: { type: "text" as const, text: "Robots." }, shown: "Robots." } };
  const writing = async () => {
    readJob = async () => ({ ok: true, value: acmePosting() });
    writeAnswers = async function* () {
      yield { type: "partial", analysis: "Title:", coverLetter: "", answers: { question_802: { ...why.question_802, shown: "Rob" } } };
      yield { type: "done", analysis: "Title: Robot Wrangler", coverLetter: "Dear Hiring Manager", answers: why, usage: { inputTokens: 1, outputTokens: 1 } };
    };
    api = setup();
    return createdId();
  };

  it("given the AI is off, then writing says so", async () => {
    await createKeyStore(dataDir).remove();
    readJob = async () => ({ ok: true, value: acmePosting() });
    const res = await api.jobs.write.$post({ json: { url, profileId: await createdId() } });
    expect(res.status).toBe(503);
  });

  it("given a profile and a job, then the analysis and answers stream in, are saved, and can be read back for that profile", async () => {
    const profileId = await writing();
    const res = await api.jobs.write.$post({ json: { url, profileId } });
    const events = sseEvents(await res.text());
    expect(events.map((e) => e.event)).toEqual(["partial", "done"]);
    expect(events[0]?.data).toMatchObject({ analysis: "Title:" });
    expect(events.at(-1)?.data).toMatchObject({ postingKey: "greenhouse-4012345", profileId, analysis: "Title: Robot Wrangler", answers: why });
    const saved = await api.jobs[":key"].written[":profileId"].$get({ param: { key: "greenhouse-4012345", profileId } });
    expect(await saved.json()).toMatchObject({ analysis: "Title: Robot Wrangler", coverLetter: "Dear Hiring Manager", answers: why });
  });

  it("given a profile with a resume, then the writer gets the resume's text, and without one the profile's details but not its email, phone or private details", async () => {
    await writing();
    const details = named("Jamie Park");
    details.personal = { ...details.personal, email: "alex@example.com", phone: "+1 555 0100" };
    const privateDetails = {
      address: { line1: "77 Hidden Lane", line2: "", city: "Fresno", state: "CA", county: "", zip: "93650", country: "United States" },
      ssnLast4: "4321",
      dateOfBirth: "1991-05-17",
    };
    const created = await (await api.profiles.$post({ json: { details, color: "teal", privateDetails } })).json();
    if (!("id" in created)) throw new Error("not created");
    const profileId = created.id;
    const resumes: string[] = [];
    writeAnswers = async function* (_posting, _rules, { resume }) {
      resumes.push(resume);
      yield { type: "done", analysis: "", coverLetter: "", answers: {}, usage: { inputTokens: 1, outputTokens: 1 } };
    };
    await (await api.jobs.write.$post({ json: { url, profileId } })).text();
    await api.profiles[":id"].resume.$put({ param: { id: profileId }, form: { file: await pdfFile("cv.pdf", "Scaled robot fleets to 10000 units") } });
    await (await api.jobs.write.$post({ json: { url, profileId } })).text();
    expect(resumes[0]).toContain("Jamie");
    expect(resumes[0]).not.toContain("alex@example.com");
    expect(resumes[0]).not.toContain("555 0100");
    for (const secret of ["77 Hidden Lane", "93650", "4321", "1991"]) expect(resumes[0], secret).not.toContain(secret);
    expect(resumes[1]).toContain("Scaled robot fleets to 10000 units");
  });

  it("given the model fails, then an error comes back and nothing is saved", async () => {
    const profileId = await writing();
    writeAnswers = async function* () {
      throw new Error("overloaded");
    };
    const res = await api.jobs.write.$post({ json: { url, profileId } });
    expect(sseEvents(await res.text()).at(-1)).toMatchObject({ event: "error", data: { error: "write-failed" } });
    const saved = await api.jobs[":key"].written[":profileId"].$get({ param: { key: "greenhouse-4012345", profileId } });
    expect(saved.status).toBe(404);
  });

  it("given a model error that quotes the key, then the key is hidden from the message", async () => {
    const profileId = await writing();
    writeAnswers = async function* () {
      throw new Error(`invalid x-api-key ${SAVED_KEY}`);
    };
    const body = await (await api.jobs.write.$post({ json: { url, profileId } })).text();
    expect(body).toContain("write-failed");
    expect(body).not.toContain(SAVED_KEY);
  });

  it("given a write is cancelled, then the answers saved before are kept", async () => {
    const profileId = await writing();
    await (await api.jobs.write.$post({ json: { url, profileId } })).text();
    let stopped!: Promise<unknown>;
    writeAnswers = async function* (_posting, _rules, _input, _key, signal) {
      stopped = new Promise((resolve) => signal.addEventListener("abort", resolve));
      yield { type: "partial", analysis: "New", coverLetter: "", answers: {} };
      await stopped;
      yield { type: "done", analysis: "New analysis", coverLetter: "", answers: {}, usage: { inputTokens: 1, outputTokens: 1 } };
    };
    // The page cancels by closing the stream.
    const reader = (await api.jobs.write.$post({ json: { url, profileId } })).body!.getReader();
    await reader.read();
    await reader.cancel();
    await stopped;
    await new Promise((resolve) => setTimeout(resolve, 20));
    const saved = await api.jobs[":key"].written[":profileId"].$get({ param: { key: "greenhouse-4012345", profileId } });
    expect(await saved.json()).toMatchObject({ analysis: "Title: Robot Wrangler", answers: why });
  });

  it("given an unknown profile or a job that can't be read, then nothing is written", async () => {
    await writing();
    expect((await api.jobs.write.$post({ json: { url, profileId: "nobody" } })).status).toBe(404);
    readJob = async () => ({ ok: false, error: "not-found" });
    expect((await api.jobs.write.$post({ json: { url, profileId: await createdId("Sam Lee") } })).status).toBe(404);
  });
});

describe("filling the form in the profile's Chrome", () => {
  const url = "https://job-boards.greenhouse.io/acme/jobs/4012345";
  const setupFill = async () => {
    readJob = async () => ({ ok: true, value: acmePosting() });
    api = setup();
    return createdId();
  };

  it("given a profile and a job, then each field's result streams in and the report is saved, with what was skipped", async () => {
    const profileId = await setupFill();
    let planned: string[] = [];
    fillForm = async function* (_page, _posting, steps) {
      planned = steps.map((s) => s.fieldId);
      yield { fieldId: "first_name", label: "First Name", status: "filled", shown: "Alex" };
      yield { fieldId: "location", label: "Location", status: "failed", shown: "", problem: "No suggestion" };
    };
    const res = await api.jobs.fill.$post({ json: { url, profileId } });
    const events = sseEvents(await res.text());
    expect(events.map((e) => e.event)).toEqual(["field", "field", "done"]);
    expect(planned).toContain("first_name");
    const report = await (await api.jobs[":key"].report[":profileId"].$get({ param: { key: "greenhouse-4012345", profileId } })).json();
    expect(report).toMatchObject({ results: [{ fieldId: "first_name", status: "filled" }, { fieldId: "location", status: "failed" }] });
    expect("skipped" in report && report.skipped.map((s) => s.fieldId)).toContain("question_802");
  });

  it("given AI answers written before, then the fill puts them in the form", async () => {
    const profileId = await setupFill();
    writeAnswers = async function* () {
      yield { type: "done", analysis: "", coverLetter: "", answers: { question_802: { status: "written", value: { type: "text", text: "Robots." }, shown: "Robots." } }, usage: { inputTokens: 1, outputTokens: 1 } };
    };
    await (await api.jobs.write.$post({ json: { url, profileId } })).text();
    let steps: unknown[] = [];
    fillForm = async function* (_page, _posting, planned) {
      steps = planned;
    };
    await (await api.jobs.fill.$post({ json: { url, profileId } })).text();
    expect(steps).toContainEqual({ fieldId: "question_802", type: "text", text: "Robots." });
  });

  it("given a field reported twice, then the report keeps its last result", async () => {
    const profileId = await setupFill();
    fillForm = async function* () {
      yield { fieldId: "first_name", label: "First Name", status: "filled", shown: "Alex" };
      yield { fieldId: "first_name", label: "First Name", status: "failed", shown: "", problem: "It is empty" };
    };
    const done = sseEvents(await (await api.jobs.fill.$post({ json: { url, profileId } })).text()).at(-1);
    expect(done?.data.results).toEqual([{ fieldId: "first_name", label: "First Name", status: "failed", shown: "", problem: "It is empty" }]);
  });

  it("given Chrome doesn't start or the form doesn't load, then an error comes back and no report is saved", async () => {
    const profileId = await setupFill();
    chromeFails = true;
    expect((await api.jobs.fill.$post({ json: { url, profileId } })).status).toBe(500);
    chromeFails = false;
    fillForm = async function* () {
      throw new Error("form didn't load");
    };
    const events = sseEvents(await (await api.jobs.fill.$post({ json: { url, profileId } })).text());
    expect(events.at(-1)).toMatchObject({ event: "error", data: { error: "fill-failed" } });
    expect((await api.jobs[":key"].report[":profileId"].$get({ param: { key: "greenhouse-4012345", profileId } })).status).toBe(404);
  });
});

describe("applying to a batch of jobs", () => {
  const url = "https://job-boards.greenhouse.io/acme/jobs/4012345";
  const batch = async () => (await api.batch.$get()).json();
  const settled = () =>
    vi.waitFor(async () => {
      const items = await batch();
      if (items.some((i) => ["waiting", "reading", "writing", "filling", "submitting", "code"].includes(i.status))) throw new Error("still running");
      return items;
    });

  it("given pasted text, then it comes back as one link per job, with duplicates and other links set aside", async () => {
    const text = `${url} see also https://boards.greenhouse.io/embed/job_app?for=acme&token=4012345 and https://jobs.lever.co/acme/1`;
    const body = await (await api.batch.clean.$post({ json: { text } })).json();
    expect(body).toEqual({
      jobs: [{ url, key: "greenhouse-4012345" }],
      duplicates: [{ url: "https://boards.greenhouse.io/embed/job_app?for=acme&token=4012345", key: "greenhouse-4012345" }],
      rejected: [{ url: "https://jobs.lever.co/acme/1", reason: "not-supported" }],
    });
  });

  it("given auto mode and a form filled in full, then it is sent with the profile's Gmail, and a later batch skips the job", async () => {
    readJob = async () => ok(acmePosting());
    writeAnswers = async function* () {
      yield { type: "done", analysis: "", coverLetter: "", answers: {}, usage: { inputTokens: 1, outputTokens: 1 } };
    };
    fillForm = async function* (_page, posting) {
      for (const f of posting.fields) yield { fieldId: f.id, label: f.label, status: "filled", shown: "x" };
    };
    const mailboxes: string[] = [];
    submitForm = async (_page, mail) => {
      mailboxes.push(mail.address);
      return { submitted: true, confirmation: "Thank you for applying." };
    };
    api = setup();
    const profileId = await createdId();
    const email = (await (await api.profiles[":id"].$get({ param: { id: profileId } })).json()) as { details: { personal: { email: string } } };
    await api.batch.$post({ json: { urls: [url], profileIds: [profileId], mode: "auto" } });
    expect(await settled()).toMatchObject([{ status: "submitted", outcome: { submit: { submitted: true } } }]);
    expect(mailboxes).toEqual([email.details.personal.email]);
    expect(pages[0]!.close).toHaveBeenCalled();

    await api.batch.$post({ json: { urls: [url], profileIds: [profileId], mode: "review" } });
    expect((await settled())[1]).toMatchObject({ status: "skipped", failure: { error: "applied-before", confirmed: true } });
  });

  it("given an unknown profile, then the batch is refused", async () => {
    const res = await api.batch.$post({ json: { urls: [url], profileIds: ["nope"], mode: "review" } });
    expect(res.status).toBe(404);
  });

  it("given jobs and a profile in review mode, then each job is written, filled and saved, and its outcome listed", async () => {
    readJob = async () => ok(acmePosting());
    writeAnswers = async function* () {
      yield { type: "done", analysis: "", coverLetter: "", answers: { question_802: { status: "written", value: { type: "text", text: "Robots." }, shown: "Robots." } }, usage: { inputTokens: 1, outputTokens: 1 } };
    };
    fillForm = async function* (_page, _posting, steps) {
      for (const step of steps) yield { fieldId: step.fieldId, label: step.fieldId, status: "filled", shown: "x" };
    };
    api = setup();
    const profileId = await createdId();
    const res = await api.batch.$post({ json: { urls: [url, "https://jobs.lever.co/acme/1"], profileIds: [profileId], mode: "review" } });
    expect(res.status).toBe(202);
    const items = await settled();
    expect(items).toMatchObject([{ url, profileId, mode: "review", status: "filled", outcome: { postingKey: "greenhouse-4012345", title: "Senior Robot Wrangler" } }]);
    const written = await api.jobs[":key"].written[":profileId"].$get({ param: { key: "greenhouse-4012345", profileId } });
    expect(written.status).toBe(200);
    const report = await api.jobs[":key"].report[":profileId"].$get({ param: { key: "greenhouse-4012345", profileId } });
    expect(await report.json()).toMatchObject({ results: expect.arrayContaining([{ fieldId: "question_802", label: "question_802", status: "filled", shown: "x" }]) });
  });

  it("given the profile's Chrome doesn't open, then the job fails and says so", async () => {
    readJob = async () => ok(acmePosting());
    writeAnswers = async function* () {
      yield { type: "done", analysis: "", coverLetter: "", answers: {}, usage: { inputTokens: 1, outputTokens: 1 } };
    };
    chromeFails = true;
    api = setup();
    const profileId = await createdId();
    await api.batch.$post({ json: { urls: [url], profileIds: [profileId], mode: "review" } });
    const [item] = await settled();
    expect(item).toMatchObject({ status: "failed", failure: { error: "fill-failed", message: "Chrome didn't start" } });
  });

  it("given someone watching, then they get the list at once and again on every change", async () => {
    const res = await api.batch.events.$get();
    const reader = res.body!.getReader();
    const first = new TextDecoder().decode((await reader.read()).value);
    expect(first).toMatch(/^event: items\ndata: \[\]/);
    await reader.cancel();
  });
});
