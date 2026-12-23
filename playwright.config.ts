import { defineConfig, devices } from "@playwright/test";
import { filesOf } from "./e2e/parts";

const port = Number(process.env.E2E_PORT ?? 3210);
/** Set E2E_BASE_URL to test a deployed site instead of the local build. */
const deployed = process.env.E2E_BASE_URL;
const baseURL = deployed ?? `http://127.0.0.1:${port}`;

/** Without E2E_BASE_URL this runs against a production build: `pnpm build` and `pnpm db:up` first. */
export default defineConfig({
  testDir: "e2e",
  ...filesOf(process.env.E2E_PART),
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  // GitHub's machine has two cores, and Playwright would use one of them. The tests mostly wait.
  workers: process.env.CI ? 2 : undefined,
  // The list shows how far it got when the job is stopped.
  reporter: process.env.CI ? [["list"], ["github"], ["html", { open: "never" }]] : "list",
  use: { baseURL, trace: "on-first-retry" },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"] } },
    { name: "phone", use: { ...devices["Desktop Chrome"], viewport: { width: 375, height: 740 }, hasTouch: true } },
  ],
  webServer: deployed
    ? undefined
    : {
        command: `node --conditions=react-server scripts/e2e/server.ts ${port}`,
        gracefulShutdown: { signal: "SIGTERM", timeout: 5_000 },
        url: baseURL,
        reuseExistingServer: false,
      },
});
