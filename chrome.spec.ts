import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { closeChrome, launchChrome } from "../../src/core/browser/chrome";

test("given a profile's Chrome, when a page opens in it, then the page is not told the browser is automated", async () => {
  const userDataDir = await mkdtemp(join(tmpdir(), "pingpong-chrome-"));
  try {
    const chrome = await launchChrome(userDataDir, { headless: true });
    const page = await chrome.newPage();
    const automated = await page.evaluate(() => navigator.webdriver);
    await chrome.close();

    expect(automated).toBe(false);
  } finally {
    await rm(userDataDir, { recursive: true, force: true });
  }
});

test("given a profile's Chrome left running by an earlier run of the app, when it is opened again, then that Chrome is used", async () => {
  const userDataDir = await mkdtemp(join(tmpdir(), "pingpong-chrome-"));
  try {
    const earlier = await launchChrome(userDataDir, { headless: true });
    const page = await earlier.newPage();
    await page.goto("data:text/html,<title>left open</title>");

    const again = await launchChrome(userDataDir, { headless: true });
    const titles = await Promise.all(again.context.pages().map((p) => p.title()));
    await again.close();

    expect(titles).toContain("left open");
  } finally {
    await rm(userDataDir, { recursive: true, force: true });
  }
});

test("given a port noted by a Chrome that has since died and now used by another profile's Chrome, when the profile is opened, then its own Chrome is started", async () => {
  const mine = await mkdtemp(join(tmpdir(), "pingpong-chrome-"));
  const other = await mkdtemp(join(tmpdir(), "pingpong-chrome-"));
  try {
    const otherChrome = await launchChrome(other, { headless: true });
    await (await otherChrome.newPage()).goto("data:text/html,<title>other profile</title>");
    const [otherPort] = (await readFile(join(other, "pingpong-port"), "utf8")).split(" ");
    await writeFile(join(mine, "pingpong-port"), `${otherPort} 999999`);

    const myChrome = await launchChrome(mine, { headless: true });
    const titles = await Promise.all(myChrome.context.pages().map((p) => p.title()));
    await myChrome.close();
    await otherChrome.close();

    expect(titles).not.toContain("other profile");
  } finally {
    await rm(mine, { recursive: true, force: true });
    await rm(other, { recursive: true, force: true });
  }
});

test("given a profile's Chrome left running by an earlier run of the app, when it is closed by its folder, then the folder can be deleted", async () => {
  const userDataDir = await mkdtemp(join(tmpdir(), "pingpong-chrome-"));
  await launchChrome(userDataDir, { headless: true });

  await closeChrome(userDataDir);

  // The same delete the app does when a profile is removed.
  await expect(rm(userDataDir, { recursive: true, maxRetries: 10 })).resolves.toBeUndefined();
});

test("given a login cookie set in a profile's Chrome, when it is closed and reopened, then the cookie is still there", async () => {
  const userDataDir = await mkdtemp(join(tmpdir(), "pingpong-chrome-"));
  try {
    const first = await launchChrome(userDataDir, { headless: true });
    await first.context.addCookies([
      { name: "session", value: "abc", domain: "example.com", path: "/", expires: Date.now() / 1000 + 3600 },
    ]);
    await first.close();

    const second = await launchChrome(userDataDir, { headless: true });
    const cookies = await second.context.cookies("https://example.com");
    await second.close();

    expect(cookies.map((c) => c.value)).toEqual(["abc"]);
  } finally {
    await rm(userDataDir, { recursive: true, force: true });
  }
});
