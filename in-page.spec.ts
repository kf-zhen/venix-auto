import { expect, test } from "@playwright/test";
import { inPage } from "../../src/core/browser/in-page";

test("given a page function as the dev server compiles it, with its inner functions named by a helper, then it still runs in the page", async ({ page }) => {
  // tsx turns `const seen = (x) => …` into `const seen = __name((x) => …, "seen")`; `__name` exists only in Node.
  const compiled = Object.assign(() => 0, {
    toString: () => '() => { const seen = __name((x) => x * 2, "seen"); return seen(21); }',
  });

  expect(await inPage(page, compiled)).toBe(42);
});
