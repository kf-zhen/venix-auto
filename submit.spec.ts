import { expect, test, type BrowserContext } from "@playwright/test";
import { greenhouseSubmitForm } from "../../src/core/ats/greenhouse/submit";
import { gmailInbox } from "../../src/core/mail/gmail";
import { submitForm } from "../../src/core/submit/flow";

// Stand-ins for a Greenhouse form that asks for an emailed code, and for Gmail; served by route, never live sites.
const JOB = "https://job-boards.greenhouse.io/acme/jobs/1";
const MAIL = "https://mail.google.com/mail/u/0/";
const CODE = "AbCd1234";

const FORM = `<!doctype html><title>Acme</title><form id="f">
<input id="first_name" value="Alex">
<div id="code" hidden>${Array.from({ length: 8 }, (_, i) => `<input id="security-input-${i}" maxlength="1">`).join("")}
<button type="button">Resend code</button></div>
<p id="security-code-error" class="helper-text--error" hidden>Incorrect code</p>
<button type="submit">Submit application</button></form>
<script>
f.onsubmit = (e) => {
  e.preventDefault();
  if (code.hidden) return void (code.hidden = false);
  const typed = [...document.querySelectorAll('[id^="security-input-"]')].map((b) => b.value).join("");
  if (typed === "${CODE}") location.href = "${JOB}/confirmation";
  else document.getElementById("security-code-error").hidden = false;
};
</script>`;

const AT = (d: Date) =>
  `${d.toLocaleString("en-US", { month: "short" })} ${d.getDate()}, ${d.getFullYear()}, ${d.toLocaleString("en-US", { hour: "numeric", minute: "2-digit", hour12: true })}`;

/** Gmail with one conversation of code emails from Acme: yesterday's code, and one sent now. */
function gmail(address: string, at = AT) {
  const yesterday = new Date(Date.now() - 86_400_000);
  const message = (sent: Date, code: string) =>
    `<div role="listitem"><span class="g3" title="${at(sent)}">${at(sent)}</span><div class="a3s">Copy and paste this code into the security code field on your application: ${code} After you enter the code, resubmit your application.</div></div>`;
  return `<!doctype html><title>Search results - ${address} - Gmail</title><body></body>
<script>
const list = '<table><tr class="zA"><td>Greenhouse</td><td>Security code for your application to Acme</td></tr><tr class="zA"><td>Newsletter</td></tr></table>';
const thread = '${message(yesterday, "OLDCODE1")}${message(new Date(), CODE)}';
const render = () => (document.body.innerHTML = location.hash.startsWith("#search") ? list : thread);
addEventListener("hashchange", render);
document.body.addEventListener("click", (e) => { if (e.target.closest("tr.zA")) location.hash = "#inbox/1"; });
render();
</script>`;
}

async function serve(context: BrowserContext, mail: string) {
  await context.route(`${JOB}/confirmation`, (r) => r.fulfill({ contentType: "text/html", body: "<h1>Thank you for applying.</h1>" }));
  await context.route(JOB, (r) => r.fulfill({ contentType: "text/html", body: FORM }));
  await context.route(`${MAIL}**`, (r) => r.fulfill({ contentType: "text/html", body: mail }));
}

const quick = { answerMs: 5_000, pollMs: 100, codeMs: 15_000, codeEveryMs: 500 };
const clock = { now: () => new Date(), sleep: (ms: number) => new Promise<void>((r) => setTimeout(r, ms)) };

test("given a form that asks for an emailed code, then the code sent after the click is read from Gmail, entered, and the form is sent", async ({ context, page }) => {
  await serve(context, gmail("alex@example.com"));
  await page.goto(JOB);
  const inbox = gmailInbox(() => context.newPage(), "Alex@example.com");
  const outcome = await submitForm(greenhouseSubmitForm(page), inbox, clock, { times: quick });
  await inbox.close();
  expect(outcome).toEqual({ submitted: true, confirmation: "Thank you for applying.", emailedCode: true });
  expect(context.pages()).toHaveLength(1);
});

test("given Gmail signed in to another account, or signed out, then no code is read and the inbox says why", async ({ context }) => {
  await serve(context, gmail("someone@example.com"));
  const other = await gmailInbox(() => context.newPage(), "alex@example.com").findCode(new Date(), new Set());
  expect(other).toMatchObject({ ok: false, error: expect.stringContaining("someone@example.com") });

  await context.unroute(`${MAIL}**`);
  await context.route(`${MAIL}**`, (r) => r.fulfill({ contentType: "text/html", body: `<script>location.replace("https://accounts.google.com/signin")</script>` }));
  await context.route("https://accounts.google.com/**", (r) => r.fulfill({ contentType: "text/html", body: "<title>Sign in</title>" }));
  const signedOut = await gmailInbox(() => context.newPage(), "alex@example.com").findCode(new Date(), new Set());
  expect(signedOut).toMatchObject({ ok: false, error: expect.stringContaining("signed in") });
});

test("given Gmail showing its dates in another language, then it says so rather than waiting for a code it can't date", async ({ context }) => {
  await serve(context, gmail("alex@example.com", (d) => `${d.getFullYear()}년 ${d.getMonth() + 1}월 ${d.getDate()}일 오전 9:31`));
  const found = await gmailInbox(() => context.newPage(), "alex@example.com").findCode(new Date(), new Set());
  expect(found).toMatchObject({ ok: false, error: expect.stringContaining("English") });
});
