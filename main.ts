import { readFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { join, resolve } from "node:path";
import { createAnthropic } from "@ai-sdk/anthropic";
import { serve } from "@hono/node-server";
import { closeChrome, launchChrome } from "../core/browser/chrome";
import { createBrowserManager } from "../core/browser/manager";
import { createProfileStore } from "../core/profiles/store";
import { readResume, type ResumeReader } from "../core/resume/parse";
import { createAnswersStore } from "../core/answers/store";
import { createGreenhouseAdapter } from "../core/ats/greenhouse/adapter";
import { jobKeyOf, readJob } from "../core/jobs/read";
import { createJobStore } from "../core/jobs/store";
import { writeAnswers, type Writer } from "../core/apply/write";
import { fillGreenhouseForm } from "../core/ats/greenhouse/fill";
import { greenhouseSubmitForm } from "../core/ats/greenhouse/submit";
import { gmailInbox } from "../core/mail/gmail";
import { submitForm } from "../core/submit/flow";
import { checkAnthropicKey, createAiKey, createKeyStore } from "../core/ai/key";
import { searchAddresses } from "../core/profiles/address-search";
import { createApp } from "./app";

try {
  process.loadEnvFile();
} catch {
  // No .env file; the environment may already have what is needed.
}

const dataDir = resolve(process.env.PINGPONG_DATA ?? "data");
const port = Number(process.env.PORT ?? 3001);
// The key is looked up on every call, so a key saved from the page works without a restart.
const aiKey = createAiKey({ store: createKeyStore(dataDir), envKey: process.env.ANTHROPIC_API_KEY, check: checkAnthropicKey });

// Chosen with scripts/eval-resume-reader.ts: as exact as Opus on our resumes, faster and cheaper.
const reader = (apiKey: string): ResumeReader => ({
  model: createAnthropic({ apiKey })(process.env.PINGPONG_MODEL ?? "claude-sonnet-5-5"),
  effort: (process.env.PINGPONG_EFFORT as ResumeReader["effort"]) ?? "low",
});

// The person's own prompt, sent word for word.
const writerPrompt = readFileSync(new URL("../core/apply/prompt.txt", import.meta.url), "utf8");

// Writing answers matters more than reading resumes, so it thinks a little harder.
const writer = (apiKey: string): Writer => ({
  model: createAnthropic({ apiKey })(process.env.PINGPONG_WRITER_MODEL ?? "claude-sonnet-5-5"),
  effort: (process.env.PINGPONG_WRITER_EFFORT as Writer["effort"]) ?? "medium",
  prompt: writerPrompt,
});

const browserDir = (profileId: string) => join(dataDir, "browser-profiles", profileId);
const browsers = createBrowserManager({ launch: (userDataDir) => launchChrome(userDataDir), userDataDirFor: browserDir });

const adapters = [createGreenhouseAdapter()];

const app = createApp({
  aiKey,
  profiles: createProfileStore(dataDir),
  answers: createAnswersStore(dataDir),
  browsers,
  deleteBrowserData: async (profileId) => {
    await closeChrome(browserDir(profileId));
    await rm(browserDir(profileId), { recursive: true, force: true, maxRetries: 10 });
  },
  readResume: (text, apiKey, signal) => readResume(text, reader(apiKey), signal),
  readJob: (url) => readJob(url, adapters),
  jobKey: (url) => jobKeyOf(url, adapters),
  jobs: createJobStore(dataDir),
  fillForm: fillGreenhouseForm,
  async submitForm(page, mail, used, onCode) {
    const inbox = gmailInbox(mail.openTab, mail.address);
    const clock = { now: () => new Date(), sleep: (ms: number) => new Promise<void>((r) => setTimeout(r, ms)) };
    try {
      return await submitForm(greenhouseSubmitForm(page), inbox, clock, { used, onCode });
    } finally {
      await inbox.close();
    }
  },
  searchAddresses: (query, options) => searchAddresses(query, options),
  writeAnswers: (posting, ruleAnswers, input, apiKey, signal) => writeAnswers(posting, ruleAnswers, input, writer(apiKey), signal),
});

const server = serve({ fetch: app.fetch, hostname: "127.0.0.1", port }, (info) => {
  console.log(`PingPong server on http://127.0.0.1:${info.port} (data in ${dataDir})`);
});

// Close every profile's Chrome cleanly so its session is saved.
async function shutdown() {
  await browsers.closeAll();
  server.close();
  process.exit(0);
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
