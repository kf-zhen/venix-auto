# PingPong design direction

How PingPong is built: what it does, the decisions behind it, and how we
work on it.

## Core principle

**Code drives the browser. The LLM writes text.**

- Browser work is deterministic: Playwright plus one adapter per ATS.
- The LLM gets the questions a form asks and returns answers. It does not
  navigate, click or decide what to do next.
- An agent drives the browser only for forms with no adapter (see "Unknown
  ATS" below).

## Decisions

| # | Decision |
|---|---|
| 1 | TypeScript on Node, run with `tsx`. Playwright for the browser, Zod for schemas, Vercel AI SDK for every LLM call, so the provider and model can differ per task. Claude Code and the Agent SDK are not part of the app. |
| 1a | The app is a GUI: a local web app (Node server plus a React page on `localhost`). Later it is packaged as an Electron app. The browser and LLM code lives in the server, not the page, so the move to Electron's main process needs no rewrite. |
| 2 | One Chrome per profile, each with its own user-data directory under `data/browser-profiles/`. The app starts installed Chrome as an ordinary program with only a set debugging port, and Playwright attaches to it (`connectOverCDP`). A Chrome Playwright launches itself carries automation switches: Google refuses sign-ins from it, and extensions and the sandbox are off. Chrome is detached, so it outlives a restart of the app; its port and process id are noted in the folder (`pingpong-port`), and the next open attaches to it while that process is alive and answering. Deleting a profile closes such a Chrome first. The user's everyday Chrome is never touched. |
| 3 | Review is the default: the form is filled, checked, and left open for the user to submit. Auto mode, chosen per batch, also sends each form whose required questions are all filled. |
| 4 | Thin slice first: one page takes one URL and one profile, all the way to a filled form. The queue, batches, state machine and database come after that works on real forms. |
| 5 | Greenhouse is the first adapter. Questions are read from its public job board API; the page is used only to fill. |
| 6 | Answers come from the profile and the common answers first (an answer bank is planned). Whatever is left goes to one LLM call per application, with structured output checked by a Zod schema built from the form. Choice fields can only take options the form actually offers. |
| 7 | Every field is read back after filling. A field that can't be filled or checked is reported for the user, never guessed. |
| 8 | Edge cases are handled at three levels (see below): adapter script, single-field rescue, whole-form agent. Only the adapter script is built so far. The agent sits behind the same adapter interface, so the rest of the system treats it like any other adapter. |
| 9 | Never bypass CAPTCHAs, logins or anti-abuse checks. Stop and hand the form to the user. |

## Edge cases: three levels

Level 1 is built for Greenhouse; levels 2 and 3 are the plan.

1. **Adapter script.** The normal path, no LLM. Fill each field, read it back.
2. **Single-field rescue.** When one field fails to fill or doesn't read back
   right, the model gets that field's snapshot (`locator.ariaSnapshot()`) and
   the intended answer, plus a few fixed tools: click, type, select option,
   check. A small step limit, then the field is read back again. What worked
   is saved per ATS and field label, so next time it runs as a script without
   the LLM. The fallback gradually turns into script.
3. **Whole-form agent.** For an ATS with no adapter: the same tools plus page
   snapshot, scroll and upload, in an AI SDK tool loop. The tools wrap the
   profile's Playwright `Page` directly. In review mode the agent has no
   submit tool.

Levels 2 and 3 are our own small toolset on Playwright and the AI SDK, not
Stagehand. Checked December 2026 (v4.x): Stagehand dropped Playwright and
drives Chrome over its own CDP layer, so a Playwright `Page` can't be handed
to it and adapters would have to be ported; and its action cache works only
on Browserbase's cloud browsers, so with a local browser every call runs the
LLM. Its idea of observing once and saving the selector is what level 2's
saved fixes do locally.

The agent never runs arbitrary JavaScript, and a field that is still wrong
after a rescue goes to the user.

## Thin slice

A minimal page: pick a profile, paste a Greenhouse URL and press Read, then
"Write the rest with AI" and "Fill in Chrome". Each step shows its progress
live; the fill ends with a report.

1. Check the URL and choose the adapter (Greenhouse).
2. Read the job description and questions (public API, no browser).
3. Fill answers from the profile's data and the common answers.
4. Make one LLM call, with the person's own prompt, for the remaining and
   free-text questions (cover letter included), validated with Zod.
5. Open the profile's Chrome and navigate to the form.
6. Fill, upload the resume, and read every field back.
7. Show a report: what was filled, what needs the user. Leave the tab open.

This step saves its output (questions, answers, report) as files in the job's
folder, so the user can inspect a run and the answers can be reused on a
retry instead of regenerated.

## Web stack

| Part | Choice |
|---|---|
| Server | Hono on `@hono/node-server`, bound to `127.0.0.1` only. It owns Playwright, the AI SDK and all data. |
| Page to server | Hono's typed RPC client (`hc`), so the page and the server share types without codegen. Zod checks every request body. |
| Live updates | Server-sent events for progress and status (`streamSSE`); user actions are plain POST requests. |
| Page | Vite + React, TanStack Query for server data, shadcn/ui + Tailwind for components. Light and dark themes: the page follows the system unless the corner switch picks one, saved in the browser's local storage and set before the first paint. A data router (`createBrowserRouter`), so a form can block leaving. |
| Tests | Vitest for logic; Playwright Test for adapters against saved fixture pages. |
| Package manager | npm. |

One package, one `package.json`:

```text
src/
  core/      pipeline, adapters, LLM, profiles; no HTTP, no React
  server/    Hono routes and SSE; calls core
  web/       React page; talks to the server only through hc
data/        profiles, resumes, browser profiles, job folders (git-ignored)
```

`core` doesn't import from `server` or `web`, so it can be run from a script
in development and moved into Electron's main process later.

`npm run dev` starts both: `tsx watch` restarts the server on change, and
Vite hot-reloads the page and proxies `/api` to the server. A server restart
closes the profile browsers cleanly; their user-data directories keep the
sessions.

### The Anthropic key

The first page asks for an Anthropic API key, and the app opens only once
Anthropic accepts it. The key is checked by listing models, which costs
nothing, and is saved only if it passes, in `data/secrets.json` (git-ignored;
owner-only on macOS and Linux, while on Windows it keeps the data folder's
permissions). Each AI call reads the current key, so saving a key needs no
restart. The status is checked again on every page load; a key that is
refused or can't be checked closes the app until it is fixed.

The key never goes back to the page: the page sees only whether it works and
its last four characters. Errors passed to the page have the key cut out.
Spaces and quotes around a pasted key are dropped, so a line copied from a
`.env` file works.

Other websites open in the same browser can't use the API: the server answers
only requests addressed to `localhost`, `127.0.0.1` or `[::1]` (against DNS
rebinding), and refuses non-GET requests whose `Origin` isn't the page's own,
so no website can swap in its own key. The Vite proxy keeps the browser's
`Host` for this check. `ANTHROPIC_API_KEY` in
the environment wins over the saved key and can't be changed from the page.
Encrypting the saved key comes with Electron (`safeStorage`).

## Code style

- Functional core, imperative shell. Mapping fields to answers, planning a
  fill and building reports are pure functions over immutable data. Browser,
  LLM, files and HTTP stay at the edges.
- Plain TypeScript with async/await and a small `Result` type for expected
  failures. No Effect, RxJS or Solid for now. Effect can be reconsidered if
  error, retry and resource handling in `core` get messy.
- Progress comes out of `core` as async generators, sent to the page over SSE.

## Development process

- **TDD with BDD-style names.** One test per behaviour, named like a spec
  ("given ..., when ..., then ..."). Write the failing test first, then the
  code. No Cucumber or Gherkin. Test behaviour, not wording.
- **Fast by default.** Vitest for logic (milliseconds), fakes for the LLM,
  Playwright adapter tests against saved fixture pages. A husky pre-commit
  hook runs the typecheck, Vitest and Playwright on every commit.
- **Small atomic commits.** One behaviour per commit: test and code together,
  passing, pushed.
- **Short-lived feature branches off `main`**, merged directly when done, then
  deleted. No `develop` or release branches.
- **Light docs.** This file is the only design doc, edited when a decision
  changes. The git log is the history: no decision log, progress log or run
  log.
- **Sub-agents only for large, well-defined pieces.** Small TDD steps are done
  directly.

## Adapter interface

```ts
interface AtsAdapter {
  jobKey(url: URL): string | null; // the posting's key, without reading; null = not this ATS
  readPosting(url: URL): Promise<Result<JobPosting, ReadJobError>>; // Greenhouse: API, no page needed
}
```

A `JobPosting` is the same for every ATS: title, company, location, the
description as plain text, and every question in form order. Each question
is a `FormField` with an id, a section (application or voluntary
self-identification), a label, help text, a required flag, a type (short
text, long text, file, one choice, several choices), its options, and the
most characters it takes when it has a limit (Greenhouse's page caps every
one-line box at 255; its API doesn't say, so the reader adds it). Hidden
fields are left out; a type the adapter doesn't know is kept as "unknown" so
it is never silently dropped. Reading fails as `not-supported` (no adapter
for the URL), `not-found` (closed or unknown job) or `unavailable` (the ATS
couldn't be reached or understood). The agent fallback will implement the
same interface.

Greenhouse reads `boards-api.greenhouse.io/v1/boards/<board>/jobs/<id>?questions=true`.
Its questions come in three lists, read in this order: the application and
location questions, the EEOC compliance questions, and the newer demographic
questions. A company careers page that embeds Greenhouse links with only
`gh_jid=<id>`; the board is found by following the redirects from
`boards.greenhouse.io/embed/job_app?token=<id>`.

## Profiles

The profiles are different people, each with a resume, profile facts and
their own browser profile. Facts shared by every profile live in one common
file.

A profile is stored as `data/profiles/<id>/profile.json` plus `resume.pdf`,
the one current resume that gets attached to applications. Its details are
the resume's content: personal details, summary, skill groups, experience
(each role has projects with bullets) and education. Dates are month and
year, with a "current" flag. The full name is the profile's name and gives
the avatar initials.

Reading a resume: the PDF's text is extracted deterministically (`unpdf`),
then one streamed model call turns it into the details schema. The details
reach the page over SSE as they are written, so the form fills in field by
field (read-only meanwhile; cancel or failure puts it back). The result only
fills the form; nothing is saved until the user checks it and saves. A newer
resume is read the same way and compared with the saved details: personal
fields one by one, jobs matched by company and start date, schools by
college and degree, skill groups by category. The user ticks which changes
to take. A field the new resume leaves empty never clears a saved value.

Private details are what forms ask that a resume doesn't tell: home address,
the last four SSN digits and date of birth. They sit beside the details in
`profile.json` and no resume reading or sync touches them.

Every address box but line 2 (the person's own) offers places of its kind
as you type. States and countries come from built-in lists
(`core/profiles/address-lists.ts`), at once and with no outside service:
US states only while the country is the US. Each matches by its name, a
later word in it ("carolina"), its code ("NY", "UK") or a common other
name ("USA", "England"), in the spelling forms use. Streets (houses),
cities, counties and ZIP codes are searched online: once typing pauses on
what is in the box, the server (`GET /api/address-search`, three
characters or more) asks OpenStreetMap's free Photon search, sending only
the typed text. Photon's public server is for occasional use and promises
no uptime, so these boxes may fall back to plain text. A spinning wheel
shows in the box until its search answers. The profile's state
and country stay on the server, which uses them to list nearby places
first. Each place is offered once. An address with no country is in the
United States, including one saved without it.

Picking a place fills its field and those above it: a city brings its
county, state and country, and a ZIP code brings its city too. The place
has moved when the pick's city, state or country differs from one
already filled in ("CA" and "California" are the same). Then whatever the
pick doesn't know is cleared, the street and ZIP included, rather than
left from the old place. Otherwise those fields stay as they were (Photon
often has no county). With no results, or the search down, each box is a
plain text box.

Common answers (`data/answers.json`) answer the questions forms ask beyond
the resume: work authorization, the EEO questions, relocation, notice
period and salary. Each is a fixed choice (or a number/text) with a label;
the answer rules (`core/apply/answer.ts`) turn the value into each form's
wording, e.g. work authorization into "authorized?" and "needs
sponsorship?", or East Asian into the government category Asian. A profile stores only the answers it
overrides; every other question follows the common answers, including later
changes to them.

Deleting a profile also deletes its Chrome folder, after a confirmation
that takes the profile's full name typed out.

The profile page and its form (new and edit) show the resume's details on
the left and the private details and answers on the right, one column on a
narrow window. Fields with nothing entered stand out in amber: "Not
entered" on the page, an amber border in the form; answers left blank to
follow the common ones are not marked. In the form, Enter in a field never
saves; only the Save button does. Leaving a form with unsaved changes asks
first (a router blocker for links, Back and Cancel, the browser's own
prompt for a reload or closed tab); a value typed and put back is no change.

## Answering from the profile

Before any LLM call, each question is answered from what the profile knows,
by pure functions in `core/apply`:

1. **What it asks.** The adapter tags standard fields by id (Greenhouse's
   name, email, resume, location and EEO fields). Other questions are
   matched by label rules that also name the field types they apply to. A
   yes/no question in a text box is usually a follow-up asking for detail,
   and labels starting with "If" are follow-ups, so neither is matched.
2. **What the profile says.** Resume details, private details, or the
   answers (the profile's own, else the common ones). Legal names go in name
   fields; the preferred name only where a preferred name is asked.
3. **In the form's words.** Text goes in as it is. A choice is found among
   the form's options by patterns, most specific first: East Asian picks
   "East Asian" where offered and "Asian" otherwise, "CA" picks
   "California".

Age comes from the date of birth in private details: "over 18" is Yes or
No by it, an age box gets the age, and an age group picks the option whose
range holds it ("25-34", "25 through 34", "30~40", "Under (the age of) 25",
"45+", "18 years of age or older"); where two ranges share an end, the one
that starts at the age. With no date of birth they are left. An 18 followed
by months, hours or another unit ("at least 18 months of experience") is
not the over-18 question.

A text question about where the person lives or will work from ("Where
will you be working from?", "Where are you based?") gets the home city and
state, like the location field. Questions about where they'd prefer to work
(remote, hybrid, an office) are left for the AI, and one naming only the
state or country gets just that.

Work authorization and sponsorship are known only for the US, so they are
answered only when the question names the US or the job is in the US; a
state code that is also a country code ("Berlin, DE") doesn't count. A remote
job that names no place ("Remote", "Remote (Worldwide)") is done from where
the person lives, so it counts as in the US when the profile's country is.

A few standing answers are the same for every job: "How did you hear about
us?" picks the company's career page or website, else LinkedIn, else a search
engine ("Company career page" in a text box); knowing someone at the company
or being referred, having interviewed there before, and being bound by a
non-compete are No. Ties to officials, competitors or customers are not the
"know anyone" question.

Every question ends up answered, with where the answer came from, or left
with a reason: not recognised, not on the profile, no option fits, or
depends on the job's country. The rules never guess; what they leave as not
recognised or no option fits goes to the AI (see below). On real
Greenhouse forms about 60% of questions are answered this way; most of the
rest are company-specific or free text.

## Writing the rest

Consents (agreements, acknowledgements, attestations, arbitration) are
ticked by the rules, in both modes: every option worded as an agreement ("I
agree", "I acknowledge"…), a lone checkbox that doesn't refuse, or a plain
"Yes" when the question is required. The rest stay with the person and never
go to the AI: one that asks for typed words (a signature), one with no option
that agrees ("True"/"False"), and an optional Yes/No, which is an opt-in such
as marketing texts. The rules only take a question for a consent when no
other rule knows it. Work authorization for a job abroad is left too. What the
rules leave as not recognised or no option fits goes to one streamed model
call (`core/apply/write.ts`) with the person's own prompt:

- The system prompt is `core/apply/prompt.txt`, the person's prompt word for
  word, followed by the resume: the text of `resume.pdf`, or without a
  readable PDF the profile's details minus email and phone. The app adds no
  writing rules of its own; the user message holds only today's date, the
  job description, and the questions left with their field kind, whether
  required, options, and character limit. What the rules answered is not
  sent.
- The reply has the prompt's Step 1, the job analysis; Step 2, the cover
  letter, only when the form has a cover letter field; then one answer per
  question under plain keys (`q0`, `q1`…) mapped back to field ids. A choice is an enum of the form's own option labels, so
  the model can't make one up; an answer that still doesn't fit fails the
  call. Every question is answered; an empty answer means "needs you".
- An answer longer than its box is shortened on its own: a separate call
  sends only the question, the draft, its length and the limit (no prompt,
  resume or job), at the lowest effort when the writer has one, up to three
  times, each from the last try. Nothing else is written again. If none
  fits, or a call fails, it needs you, and the page shows the shortest
  draft with its length against the limit.
- The cover letter goes in the form's cover letter field. The analysis and
  cover letter also show on the job's page.
- All of it reaches the page over SSE as it is written. When done it is
  saved as `data/jobs/<posting key>/<profile id>/written.json`, beside
  `posting.json`; the page shows it next time and can write again. A cancel
  or failure keeps the saved one.

Writing uses `claude-sonnet-5-5` at medium effort (`PINGPONG_WRITER_MODEL`
and `PINGPONG_WRITER_EFFORT` override it); about 25 seconds for a
25-question form with the analysis and cover letter. Not yet chosen by
measurement.

## Filling the form

A pure `fillPlan` (`core/apply/plan.ts`) turns the rule answers and the
written ones into steps in form order: type text, choose labels, upload the
resume. What has no answer, or a choice whose answer is no longer among the
options, is listed as skipped with its reason. Filling is its own function
for now (`fillGreenhouseForm(page, posting, steps, files)`), not yet part of
the adapter interface; it yields one result per field as it goes.

The Greenhouse filler opens the posting's job-board page in the profile's
Chrome (`BrowserManager.newPage`), so the user's logins and cookies apply:

- Page ids are the API field names, except the location
  (`#candidate-location`) and demographic questions (bare numeric id).
  Choices are react-select comboboxes; a multi-select picks only the labels
  it doesn't already hold. The location is an async combobox: the
  suggestion picked has the same city (or one extending it, "New York
  City"), and any US state or "United States" typed must be named in it
  ("CA" = California), so a same-named city abroad is never picked.
  Regions it can't check ("ON") fall back to the city; ZIPs are ignored. The cover letter goes in the
  "Enter manually" box.
- The form ignores or wipes input until React hydrates, so filling starts
  after network idle, and a last pass reads every field back and refills
  once what no longer reads back right. A field that failed is tried once
  more there too, since it may have appeared (race after Hispanic) or
  finished uploading. The last result per field counts.
- The location must read back with the same city, and where the page
  shows a state or country, one that agrees with what was typed.
- The phone needs its country picked first, from the profile's country
  ("USA", "UK" and similar are mapped); it reads back as the chosen option
  or its dial code, and is checked again at the very end, since refilling
  other fields can reset it. A phone reads back by its digits, since the
  form reformats it.
- A box's own `maxlength` is checked before typing: a longer answer fails
  saying how long it is and what the box takes, rather than going in cut
  off.
- The Hispanic/Latino question is on every form even when the API leaves it
  out, and it reveals race, so the reader adds it before race.
- It never submits (sending is its own step, in auto mode only). The report (filled, not filled with the problem, left
  for the user) streams to the page over SSE and is saved as `report.json`
  beside `written.json`. The tab stays open for the user to check and
  submit.

Not handled yet: education fields and the GDPR checkbox, which some forms
show but the API doesn't list, and the single-field rescue (level 2) for a
field that still fails.

## Batches

The Apply page is the only way to apply: it takes pasted text, anything
with links in it, for one or more profiles. `cleanUrls`
(`core/batch/urls.ts`) pulls out every link (with or without `https://`,
trailing punctuation dropped), names the job each points at with the
adapters' `jobKey`, and keeps one link per job: links to a job already in the
list are duplicates, links no adapter handles are not accepted. The person
sees all three lists, can remove jobs, chooses profiles and a mode, then
starts. The server cleans the links again rather than trusting the page.

There are two modes. Review fills each form and leaves its tab open. Auto
also sends each form once every required question reads back filled (an
optional one left empty doesn't stop it); one that isn't is left open as in
review, saying which questions are missing.

A job for one profile goes through two steps in `core/batch/apply.ts`, once
its posting is read. `prepareJob` skips a job the profile sent before (in
either mode, before anything is written), answers from the profile and has
the AI write what is left (reusing what it wrote before for that profile,
and with no call when nothing is left for it). `finishJob` fills a new tab,
saves the report and, in auto mode, sends the form. The outcome counts what
was filled, not filled and left for the person; a failure keeps its reason.
A batch's AI call that runs five minutes is taken as stalled.

`createBatchRunner` (`core/batch/runner.ts`) keeps the queue in memory and
runs it in stages, each as soon as a worker is free, since the AI is the
slow one: jobs are read one at a time (a job added for several profiles is
read once for all of them), each profile has up to three jobs written at
once, and each profile's Chrome fills one form at a time, taking whichever
job was written first ("Ready to fill"); profiles fill side by side. A
failed job doesn't stop the others. Stop ends every job not yet filling: a
read or write already running finishes (what the AI wrote is kept for next
time) and the job then stops; the form being filled finishes. A job already
in the queue for a profile isn't queued twice. The page follows the whole
list over SSE (`/api/batch/events`), and each row opens its job's page
(`/apply/job?url=…&profile=…`), which shows the answers, what the AI wrote
and the fill report, and can write or fill that job again. The queue is
lost on a restart until tracking moves to SQLite.

### Submitting

`submitForm` (`core/submit/flow.ts`) works a filled form and the profile's
inbox through interfaces, so it is tested with stand-ins; the Greenhouse form
(`ats/greenhouse/submit.ts`) and Gmail (`mail/gmail.ts`) are the real ones.

- A form already showing an error isn't clicked. Otherwise the "Submit
  application" button is clicked once (the time noted first) and the page is
  watched for 30 seconds: `/confirmation` in the URL, or thanks with no form
  left, is a confirmation; the eight `security-input-*` boxes ask for a code;
  a challenge frame on show is a CAPTCHA, never attempted; error messages
  stop it.
- Asked for a code, the job's status becomes "Waiting for the emailed code",
  and a form sent with one says so. It looks in Gmail every 10 seconds for up
  to 3 minutes.
  Gmail is the profile's own Chrome, signed in once by the person (the Apply
  page has "Open Gmail" per profile; Chrome is started as an ordinary
  program, since Google refuses sign-ins from an automated one). It searches subjects
  "security code for your application" from the last day, opens those
  conversations and reads them, clicking nothing inside an email. Gmail
  keeps a company's code emails in one conversation, so the code is the one
  in the earliest message sent from the click's minute on, by the full date
  on its time (English only; another language is reported). A code entered
  before for that profile is never used again. A wrong account, a signed-out
  Gmail, or dates it can't read end the wait at once; a read that fails for
  a moment is tried again.
- The code goes into its boxes and the form is sent again. A code turned
  down gets one request for a new one through the form's own control; a
  second refusal leaves it for the person.
- Sent: the tab closes and `submitted.json` is saved beside the report.
  Clicked with nothing recognisable after it ("unclear"): saved too, marked
  unconfirmed, since it may have gone, and never clicked again. Every other
  case (no code, captcha, errors, required questions left) leaves the tab
  open, saves nothing and can be run again.

## Later, in rough order

1. Application tracking and an answer bank in SQLite, with answers the user
   has approved promoted into the bank.
2. The agent fallback for unknown ATSs.
3. Lever, Ashby and Workable adapters.
4. Packaging as an Electron app.

## Open

- Which models to use for answers and for the fallback.

Models are chosen by measurement. Resume reading uses `claude-sonnet-5-5` at
low effort: on our resumes it matched Opus at high effort fact for fact, in
about 60% of the time and half the cost. `scripts/eval-resume-reader.ts`
reruns the comparison; `PINGPONG_MODEL` and `PINGPONG_EFFORT` override the
choice.
