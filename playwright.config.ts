import { defineConfig } from "@playwright/test";

// Browser tests: adapters against saved fixture pages, never live sites.
export default defineConfig({
  testDir: "tests/browser",
  testMatch: "**/*.spec.ts",
  fullyParallel: true,
  reporter: "list",
  use: {
    channel: "chrome",
    headless: true,
    trace: "retain-on-failure",
  },
});
