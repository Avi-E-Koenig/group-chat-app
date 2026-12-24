import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { limitsAt } from "../lib/domain/live-limit";
import { createTestDb, fillMonth } from "../lib/db/testing";

const DATA = "**/api/guest";
const INVITE = `/join/${"a1".repeat(16)}`;

/** How often the page has asked for the sample clubs. */
function countLoads(page: Page) {
  const loads: string[] = [];
  page.on("request", (request) => new URL(request.url()).pathname === "/api/guest" && loads.push(request.url()));
  return loads;
}

test("asks for the club once, before the code that needs it has run", async ({ page }) => {
  const loads = countLoads(page);
  await page.goto("/guest");
  await expect(page.getByRole("article").first()).toBeAttached();
  const from = await page.evaluate(() =>
    performance
      .getEntriesByType("resource")
      .filter(({ name }) => name.endsWith("/api/guest"))
      .map((entry) => (entry as PerformanceResourceTiming).initiatorType),
  );
  expect(from).toEqual(["link"]);
  expect(loads).toHaveLength(1);
});

test("loads the club only once someone goes there from the landing page", async ({ page }) => {
  const loads = countLoads(page);
  await page.goto("/");
  const link = page.locator('a[href="/guest"]').first();
  await link.hover();
  await page.waitForLoadState("networkidle");
  expect(loads).toHaveLength(0);
  await link.click();
  await expect(page.getByRole("article").first()).toBeAttached();
  expect(loads).toHaveLength(1);
});

test("shows a still outline until the club is there, and nothing jumps", async ({ page }) => {
  await page.addInitScript(() => {
    const shifts = Object.assign(window, { shifted: 0 });
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) shifts.shifted += (entry as PerformanceEntry & { value: number }).value;
    }).observe({ type: "layout-shift", buffered: true });
  });
  let open = () => {};
  const opened = new Promise<void>((resolve) => (open = resolve));
  await page.route(DATA, async (route) => (await opened, route.continue()));
  await page.goto("/guest");
  const outline = page.getByTestId("outline");
  await expect(outline).toBeVisible();
  await expect(page.getByRole("status")).toHaveText("Opening the clubhouse…");
  expect(await outline.evaluate((element) => element.getAnimations({ subtree: true }).length)).toBe(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  open();
  await expect(page.getByRole("heading", { level: 1, name: "thursday-run" })).toBeVisible();
  await expect(outline).toHaveCount(0);
  await expect(page.getByTestId("online")).toBeVisible();
  expect(await page.evaluate(() => (window as unknown as { shifted: number }).shifted)).toBeLessThan(0.01);
});

test("tries again without a new page, as often as it takes", async ({ page }) => {
  let failures = 0;
  await page.route(DATA, (route) =>
    ++failures === 1 ? route.fulfill({ status: 500 }) : failures === 2 ? route.abort() : route.continue(),
  );
  await page.goto("/guest");
  await page.evaluate(() => Object.assign(window, { isSamePage: true }));
  const status = page.getByRole("status");
  const again = page.getByRole("button", { name: "Try again" });
  await expect(status).toContainText("didn’t load");
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await status.evaluate((element) => {
    const said: string[] = [];
    Object.assign(window, { said });
    new MutationObserver(() => said.push(element.textContent)).observe(element, {
      ...{ characterData: true, childList: true, subtree: true },
    });
  });
  await again.focus();
  await page.keyboard.press("Enter");
  // The same words once more, and in between others, so a screen reader says them again.
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { said: string[] }).said))
    .toEqual(["Opening the clubhouse…", expect.stringContaining("didn’t load")]);
  await expect(again).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { level: 1, name: "thursday-run" })).toBeFocused();
  expect(await page.evaluate(() => "isSamePage" in window)).toBe(true);
  expect(failures).toBe(3);
});

test("leads the focus into a thread that covers the channel", async ({ page }) => {
  let failures = 0;
  await page.route(DATA, (route) => (++failures === 1 ? route.fulfill({ status: 500 }) : route.continue()));
  await page.goto("/guest/club_run/ch_run_thursday_run/m_0025");
  await page.getByRole("button", { name: "Try again" }).press("Enter");
  await expect(page.getByRole("heading", { level: 2, name: "Thread" })).toBeVisible();
  await expect(page.locator(":focus")).toHaveCount(1);
});

test("opens as new for a guest who leaves while it is tried again", async ({ page }) => {
  let failures = 0;
  await page.route(DATA, (route) => (++failures === 1 ? route.fulfill({ status: 500 }) : undefined));
  await page.goto("/guest");
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByRole("status")).toHaveText("Opening the clubhouse…");
  await page.getByRole("complementary", { name: "Guest mode" }).getByRole("link", { name: "Sign up" }).click();
  await expect(page).toHaveURL("/sign-up");
  await page.goBack();
  await expect(page.getByTestId("outline")).toBeVisible();
});

test("opens as new for a guest who gave up and comes back", async ({ page }) => {
  let isSlow = false;
  await page.route(DATA, (route) => (isSlow ? undefined : route.fulfill({ status: 500 })));
  await page.goto("/guest");
  const status = page.getByRole("status");
  await expect(status).toContainText("didn’t load");
  const failed = page.waitForResponse(DATA);
  await page.getByRole("button", { name: "Try again" }).click();
  await failed;
  await expect(status).toContainText("didn’t load");
  isSlow = true;
  await page.getByRole("complementary", { name: "Guest mode" }).getByRole("link", { name: "Sign up" }).click();
  await expect(page).toHaveURL("/sign-up");
  await page.goBack();
  await expect(page.getByTestId("outline")).toBeVisible();
  await expect(page.getByRole("button", { name: "Try again" })).toHaveCount(0);
});

test("starts fresh for a guest who left and comes back", async ({ page }) => {
  const loads = countLoads(page);
  await page.goto("/guest");
  const online = page.getByTestId("online");
  await expect(online).toContainText("Nell", { timeout: 8000 });
  await page.getByRole("textbox", { name: "Message #thursday-run" }).fill("Back in a minute");
  await page.keyboard.press("Enter");
  const mine = page.getByRole("article").filter({ hasText: "Back in a minute" });
  await expect(mine).toBeVisible();
  await page.getByRole("complementary", { name: "Guest mode" }).getByRole("link", { name: "Sign up" }).click();
  await expect(page).toHaveURL("/sign-up");
  await expect(online).toBeHidden();
  await page.goBack();
  await expect(online).toBeVisible();
  await expect(online).not.toContainText("Nell");
  await expect(mine).toHaveCount(0);
  expect(loads).toHaveLength(2);
  await expect(online).toContainText("Nell", { timeout: 8000 });
});

test.describe("sign-up", () => {
  test.skip(Boolean(process.env.E2E_BASE_URL), "starts the local build with other settings");
  test.skip(({ viewport }) => viewport!.width < 760, "runs once");

  // On a busy computer the servers take their time to start.
  test.slow();

  /** The same build, set up differently. It sends no email and never reaches Ably. */
  async function start(settings: { AUTH_DATABASE_URL: string; SIGN_UP_OPEN: string }) {
    const free = createServer().listen(0, "127.0.0.1");
    await new Promise((resolve) => free.once("listening", resolve));
    const { port } = free.address() as { port: number };
    await new Promise((resolve) => free.close(resolve));
    const url = `http://127.0.0.1:${port}`;
    const server = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "--port", String(port)], {
      env: {
        ...process.env,
        ...settings,
        APP_DATABASE_URL: settings.AUTH_DATABASE_URL,
        ABLY_API_KEY: "",
        BETTER_AUTH_SECRET: "only-for-tests-only-for-tests-only-for-tests",
        BETTER_AUTH_URL: url,
        SMTP_HOST: "127.0.0.1",
        SMTP_PORT: "9",
        EMAIL_FROM: "hello@usuals.example",
      },
    });
    const ended = new Promise((resolve) => server.once("exit", resolve));
    await expect
      .poll(
        () =>
          fetch(url).then(
            ({ status }) => status,
            () => 0,
          ),
        { timeout: 15_000 },
      )
      .toBe(200);
    return { url, stop: () => (server.kill("SIGKILL"), ended) };
  }

  async function expectClosed(page: Page) {
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("New accounts are closed at the moment");
    await expect(page.getByRole("textbox")).toHaveCount(0);
    await expect(page.getByRole("button")).toHaveCount(0);
    await expect(page.getByRole("link", { name: "Try as guest" })).toHaveAttribute("href", "/guest");
    // Neither when it opens, nor how many people there are.
    await expect(page.getByRole("main")).not.toContainText(/\d/);
  }

  test("says it's closed near the monthly limit, and keeps the invite", async ({ page }) => {
    const db = await createTestDb();
    const { url, stop } = await start({ AUTH_DATABASE_URL: db.urls.auth, SIGN_UP_OPEN: "true" });
    try {
      await fillMonth(db.owner, limitsAt(new Date()).signUps - 1);
      await page.goto(`${url}/sign-up?next=${INVITE}`);
      await expect(page.getByLabel("Your name")).toBeVisible();
      await fillMonth(db.owner, limitsAt(new Date()).signUps);
      await page.reload();
      await expectClosed(page);
      expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
      await page.getByRole("link", { name: "Sign in" }).click();
      await expect(page).toHaveURL(`${url}/sign-in?${new URLSearchParams({ next: INVITE })}`);
    } finally {
      await stop();
      await db.drop();
    }
  });

  test("asks the database only for its own page, and shows the form when there is no answer", async ({ page }) => {
    let asked = 0;
    const database = createServer((socket) => (asked++, socket.destroy())).listen(0, "127.0.0.1");
    await new Promise((resolve) => database.once("listening", resolve));
    const { port } = database.address() as { port: number };
    const AUTH_DATABASE_URL = `postgres://nobody:nothing@127.0.0.1:${port}/none`;
    const [open, off] = await Promise.all([
      start({ AUTH_DATABASE_URL, SIGN_UP_OPEN: "true" }),
      start({ AUTH_DATABASE_URL, SIGN_UP_OPEN: "" }),
    ]);
    try {
      await page.goto(`${off.url}/sign-up`);
      await expectClosed(page);
      await page.goto(`${open.url}/guest`);
      await expect(page.getByRole("article").first()).toBeAttached();
      const signUp = page.getByRole("complementary", { name: "Guest mode" }).getByRole("link", { name: "Sign up" });
      await signUp.hover();
      await page.waitForLoadState("networkidle");
      expect(asked).toBe(0);
      await signUp.click();
      await expect(page.getByLabel("Your name")).toBeVisible();
      expect(asked).toBeGreaterThan(0);
    } finally {
      await Promise.all([open.stop(), off.stop()]);
      database.close();
    }
  });
});
