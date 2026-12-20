import type { Locator, Page } from "playwright";
import type { FormSnapshot, SubmitForm } from "../../submit/flow";
import { inPage } from "../../browser/in-page";

const CLICK_WAIT = 10_000;
const SEND = /^\s*submit( application)?\s*$/i;
const NEW_CODE = /\b(re-?send|new code|another code|send (me )?(a |an )?(new|another)|request (a |an )?(new|another))/i;

/**
 * What the page shows. A challenge counts only when its frame is on show with a size: Greenhouse pages always
 * carry reCAPTCHA's invisible badge, which is not one.
 */
const SNAPSHOT = () => {
  const seen = (el: Element) => {
    const r = el.getBoundingClientRect();
    const s = getComputedStyle(el);
    return r.width > 0 && r.height > 0 && s.visibility !== "hidden" && s.display !== "none";
  };
  const errors = [...document.querySelectorAll('[id$="-error"], .helper-text--error')]
    .filter(seen)
    .map((el) => (el as HTMLElement).innerText.trim())
    .filter(Boolean);
  const boxes = [...document.querySelectorAll<HTMLInputElement>('input[id^="security-input-"]')].filter(seen).map((el) => el.value);
  const challenge = /recaptcha[^?]*\/bframe|hcaptcha[^#]*#.*frame=challenge|challenges\.cloudflare\.com|arkoselabs|funcaptcha/i;
  const captcha = [...document.querySelectorAll("iframe")].some((f) => {
    if (!challenge.test(f.src) && !/challenge/i.test(f.title || "")) return false;
    const r = f.getBoundingClientRect();
    const s = getComputedStyle(f);
    return r.width >= 30 && r.height >= 30 && r.bottom > 0 && s.visibility !== "hidden" && s.display !== "none" && s.opacity !== "0";
  });
  const sendButton = [...document.querySelectorAll<HTMLElement>('button[type="submit"], input[type="submit"]')].some(seen);
  return { url: location.href, text: document.body.innerText.trim().slice(0, 1000), errors, boxes, captcha, sendButton };
};

/** The one such element on show, else null. */
async function onlyVisible(locator: Locator): Promise<Locator | null> {
  const shown: Locator[] = [];
  for (let i = 0; i < (await locator.count()); i++) if (await locator.nth(i).isVisible()) shown.push(locator.nth(i));
  return shown.length === 1 ? shown[0]! : null;
}

/** The filled Greenhouse form in its tab. Nothing is typed into it but the emailed code. */
export function greenhouseSubmitForm(page: Page): SubmitForm {
  return {
    front: () => page.bringToFront(),
    async clickSubmit() {
      const button = await onlyVisible(page.locator('button[type="submit"], input[type="submit"]').filter({ hasText: SEND }));
      if (!button) return "The page doesn't show one Submit application button";
      try {
        await button.click({ timeout: CLICK_WAIT });
        return null;
      } catch (e) {
        return (e instanceof Error ? e.message : String(e)).split("\n")[0]!;
      }
    },
    snapshot: (): Promise<FormSnapshot> => inPage(page, SNAPSHOT),
    async enterCode(code) {
      const boxes = page.locator('input[id^="security-input-"]');
      const count = await boxes.count();
      // One box per character; a single box takes the whole code.
      if (count === 1) await boxes.first().fill(code);
      else for (let i = 0; i < Math.min(count, code.length); i++) await page.locator(`[id="security-input-${i}"]`).fill(code[i]!);
      return (await inPage(page, SNAPSHOT)).boxes.join("");
    },
    async askNewCode() {
      const control = await onlyVisible(page.locator("button, a, [role=button]").filter({ hasText: NEW_CODE }));
      if (!control) return false;
      return control.click({ timeout: CLICK_WAIT }).then(
        () => true,
        () => false,
      );
    },
  };
}
