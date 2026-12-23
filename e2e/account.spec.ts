import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { backFrom, claimsFor } from "../lib/auth/providers-fake";
import { type Provider, PROVIDERS } from "../lib/auth/rules";
import { linkFrom, newEmail, PASSWORD, signUp } from "./mailbox";
import { stayOffline } from "./offline";

// A deployed site allows five new accounts an hour, and these would use them up.
test.skip(Boolean(process.env.E2E_BASE_URL), "creates accounts");

const newAddress = () => {
  const part = () => Math.floor(Math.random() * 254) + 1;
  return { "x-forwarded-for": `10.${part()}.${part()}.${part()}` };
};

// Its own address for each test and device, or together they would hit the limits.
test.beforeEach(async ({ context }) => {
  await context.setExtraHTTPHeaders(newAddress());
  await stayOffline(context);
});

async function signIn(page: Page, email: string, password: string) {
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.keyboard.press("Enter");
}

test("signs up, out and in again with only the keyboard", async ({ page }) => {
  const email = newEmail();
  await page.goto("/sign-up");
  // Focusing doesn't wait for it to be shown, and the form follows the title.
  await expect(page.getByLabel("Your name")).toBeVisible();
  await page.getByLabel("Your name").focus();
  await page.keyboard.type("Ann Example");
  await page.keyboard.press("Tab");
  await page.keyboard.type(email);
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { name: "Check your email" })).toBeFocused();

  await page.goto(await linkFrom(email, /Finish/));
  await page.getByLabel("New password").focus();
  await page.keyboard.type(PASSWORD);
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { name: "Your password is set" })).toBeFocused();
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL("/sign-in");
  await signIn(page, email, PASSWORD);
  await expect(page.getByText("Signed in as Ann Example")).toBeVisible();

  await page.getByRole("button", { name: "Sign out" }).focus();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL("/sign-in");
  await page.goto("/app");
  await expect(page).toHaveURL("/sign-in");
  await signIn(page, email, PASSWORD);
  await expect(page.getByText("Signed in as Ann Example")).toBeVisible();
});

/** Always numbers at GitHub and Discord, and GitHub sends a real one, so no more than fits in 53 bits. */
const newNumber = () => String(crypto.getRandomValues(new BigUint64Array(1))[0]! >> 11n);

/** Their page, with the two things someone can do there. The app under test has a stand-in for them to ask as well. */
async function pretendToBe(page: Page, provider: Provider, person: Parameters<typeof claimsFor>[1]) {
  const theirs = {
    google: "https://accounts.google.com/**",
    github: "https://github.com/**",
    discord: "https://discord.com/**",
  }[provider];
  await page.route(theirs, (route) => {
    const asked = route.request().url();
    const { searchParams } = new URL(asked);
    const cancel = new URLSearchParams({ error: "access_denied", state: searchParams.get("state")! });
    const link = (href: string, text: string) => `<a href="${href.replaceAll("&", "&amp;")}">${text}</a>`;
    return route.fulfill({
      contentType: "text/html",
      body:
        link(backFrom(asked, claimsFor(provider, person)), "Allow") +
        link(`${searchParams.get("redirect_uri")}?${cancel}`, "Cancel"),
    });
  });
}

for (const provider of Object.keys(PROVIDERS) as Provider[]) {
  test(`continues with ${provider}, signs out, and finds the account again`, async ({ page }) => {
    await pretendToBe(page, provider, { id: newNumber(), email: newEmail(), name: "Gail Example" });
    await page.goto("/sign-up");
    for (let i = 0; i < 2; i++) {
      const button = page.getByRole("button", { name: `Continue with ${PROVIDERS[provider]}` });
      await expect(button).toBeVisible();
      await button.focus();
      await page.keyboard.press("Enter");
      await page.getByRole("link", { name: "Allow" }).click();
      await expect(page).toHaveURL(/\/app/);
      await expect(page.getByText("Signed in as Gail Example")).toBeVisible();
      // On a busy computer the button can be there before the scripts are, and then nothing hears the click.
      await expect(async () => {
        await page.getByRole("button", { name: "Sign out" }).click({ timeout: 500 });
        await expect(page).toHaveURL("/sign-in", { timeout: 2_000 });
      }).toPass();
    }
  });
}

test("comes back from Google with the reason and the invite when it doesn't work", async ({ page, context }) => {
  const { email } = await signUp(context.request, "Ann Example");
  await context.clearCookies();
  await pretendToBe(page, "google", { id: newNumber(), email, name: "Ann" });
  const invite = `/join/${"0".repeat(32)}`;
  const button = page.getByRole("button", { name: "Continue with Google" });
  await page.goto(`/sign-in?${new URLSearchParams({ next: invite })}`);
  await button.click();
  await page.getByRole("link", { name: "Cancel" }).click();
  await expect(page.getByText("You didn’t finish signing in with Google")).toBeFocused();
  await button.click();
  await page.getByRole("link", { name: "Allow" }).click();
  await expect(page.getByText("already has an account")).toBeFocused();
  await signIn(page, email, PASSWORD);
  await expect(page).toHaveURL(invite);
});

test("never shows words from the address, or a bare error", async ({ page }) => {
  await page.goto("/sign-in?from=google&error=Call+this+number&error_description=Call+this+number");
  await expect(page.getByText("Signing in with Google didn’t work.")).toBeFocused();
  await expect(page.getByText("Call this number")).toHaveCount(0);
  await page.goto("/sign-in?from=Call+this+number&error=x");
  await expect(page.getByText("Signing in didn’t work.")).toBeFocused();
  await expect(page.getByText("Call this number")).toHaveCount(0);
  for (let i = 0; i < 11; i++) await page.goto("/api/auth/callback/google?state=x");
  await expect(page).toHaveURL("/sign-in?error=too_many_attempts");
  await expect(page.getByText("Too many attempts.")).toBeFocused();
});

test("signs up from an invite and lands on it", async ({ page, playwright, baseURL, context }) => {
  const owner = await playwright.request.newContext({
    baseURL,
    extraHTTPHeaders: { origin: baseURL!, "x-forwarded-for": "10.9.8.7" },
  });
  const { id } = await signUp(owner, "Olive Owner");
  const headers = { "x-viewer": id };
  const club = { name: "Night Swimmers", description: "", crest: "run", colorPair: "slate" };
  expect((await owner.post("/api/clubs", { headers, data: club })).ok()).toBe(true);
  const { clubs } = await (await owner.get("/api/clubs", { headers })).json();
  await owner.dispose();

  const email = newEmail();
  await page.goto(`/join/${clubs[0].inviteCode}`);
  await page.getByRole("link", { name: "Create an account" }).click();
  await page.getByLabel("Your name").fill("Ann Example");
  // By role, because the page before stays in the document, hidden.
  await page.getByRole("textbox", { name: "Email" }).fill(email);
  await page.getByRole("button", { name: "Email me the link" }).click();
  await expect(page.getByText(`We’ve sent an email to ${email}`)).toBeVisible();

  // Opened on another device, where nothing but the link knows about the invite.
  const other = await (await context.browser()!.newContext({ baseURL, extraHTTPHeaders: newAddress() })).newPage();
  await stayOffline(other.context());
  await other.goto(await linkFrom(email, /Finish/));
  await other.getByLabel("New password").fill(PASSWORD);
  await other.getByRole("button", { name: "Save password" }).click();
  await other.getByRole("link", { name: "Sign in" }).click();
  await signIn(other, email, PASSWORD);
  await other.getByRole("button", { name: "Join the club" }).click();
  await expect(other.getByRole("heading", { name: "Night Swimmers" }).first()).toBeAttached();
  await expect(other).toHaveURL(new RegExp(`/app/${clubs[0].id}`));
  await other.context().close();
});

test("an invite isn't lost by a press before the page is ready", async ({ page }) => {
  const invite = `/join/${"0".repeat(32)}`;
  // The page as it arrives, without its scripts.
  await page.route("**/_next/static/**/*.js", (route) => route.abort());
  await page.goto(`/sign-in?next=${encodeURIComponent(invite)}`);
  await expect(page.getByText("Create an account")).toBeVisible();
  await expect(page.getByRole("link", { name: "Create an account" })).toHaveCount(0);
  await page.unroute("**/_next/static/**/*.js");
  await page.reload();
  await page.getByRole("link", { name: "Create an account" }).click();
  await expect(page).toHaveURL(`/sign-up?${new URLSearchParams({ next: invite })}`);
});

test("a password typed before the page is ready is kept", async ({ page }) => {
  let start = () => {};
  const started = new Promise<void>((resolve) => (start = resolve));
  await page.route("**/_next/static/**/*.js", async (route) => {
    await started;
    await route.continue();
  });
  await page.goto("/choose-password#token=a", { waitUntil: "commit" });
  const password = page.getByLabel("New password");
  await password.fill(PASSWORD);
  start();
  await expect(page.getByRole("button", { name: "Save password" })).toBeEnabled();
  await expect(password).toHaveValue(PASSWORD);
});

test("a new password signs out every device, and cuts off its open tab", async ({ page, context }) => {
  test.skip(!process.env.ABLY_API_KEY, "needs Ably");
  test.skip(page.viewportSize()!.width < 760, "runs once, because it has one account to connect with");
  await context.unroute("**/api/ably/token");
  const { email } = await signUp(context.request, "Live");
  // In use elsewhere, for example by whoever took the old password.
  // The page looks at its clubs again once it is connected. Before that, it would notice by itself.
  const connected = page.waitForResponse("**/api/clubs");
  await page.goto("/app");
  await connected;

  const own = await (
    await context.browser()!.newContext({ baseURL: new URL(page.url()).origin, extraHTTPHeaders: newAddress() })
  ).newPage();
  await own.goto("/sign-in");
  await own.getByRole("link", { name: "Forgot your password?" }).click();
  await expect(own.getByRole("heading", { name: "Choose a new password" })).toBeVisible();
  await own.getByRole("textbox", { name: "Email" }).fill(email);
  await own.getByRole("button", { name: "Email me the link" }).click();
  await own.goto(await linkFrom(email, /new Usuals password/));
  await own.getByLabel("New password").fill("a new password");
  await own.getByRole("button", { name: "Save password" }).click();
  await expect(own.getByRole("heading", { name: "Your password is set" })).toBeVisible();

  await expect(page).toHaveURL("/sign-in", { timeout: 15_000 });
  await signIn(page, email, PASSWORD);
  await expect(page.getByText("Invalid email or password")).toBeFocused();
  await signIn(page, email, "a new password");
  await expect(page.getByText("Signed in as Live")).toBeAttached();
  await own.context().close();
});

test("sends the email again, and explains a link that was used", async ({ page }) => {
  const email = newEmail();
  await page.goto("/sign-up");
  await page.getByLabel("Your name").fill("Ann Example");
  await page.getByLabel("Email").fill(email);
  await page.keyboard.press("Enter");
  await page.getByRole("button", { name: "Send it again" }).click();
  await expect(page.getByRole("status")).toContainText("Asked for again");

  const link = await linkFrom(email, /Finish/);
  await page.goto(link);
  await page.getByLabel("New password").fill(PASSWORD);
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { name: "Your password is set" })).toBeVisible();
  // Another link in the same tab starts over, and the used one says so.
  await page.goto("/choose-password#token=another");
  await expect(page.getByLabel("New password")).toBeVisible();
  await page.goto(link);
  await page.getByLabel("New password").fill(PASSWORD);
  await page.keyboard.press("Enter");
  await expect(page.getByText("This link has expired or was used already.")).toBeFocused();
});

test("explains a failed sign-in, keeps the email and moves focus to the message", async ({ page }) => {
  await page.goto("/sign-in");
  await page.getByLabel("Email").fill("nobody@example.com");
  await page.getByLabel("Password").fill("whatever it was");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByText("Invalid email or password")).toBeFocused();
  await expect(page.getByLabel("Email")).toHaveValue("nobody@example.com");
});

for (const path of [
  "/sign-in",
  "/sign-in?from=github&error=email_not_found",
  "/sign-up",
  "/forgot-password",
  "/choose-password#token=a",
  "/choose-password",
  "/privacy",
]) {
  test(`${path} is accessible and never scrolls sideways`, async ({ page }) => {
    await page.goto(path);
    // These two know about the providers only once they are asked for, so the form follows the title.
    if (path.startsWith("/sign-")) await expect(page.getByLabel("Email")).toBeVisible();
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  });
}

test("says so when there are no live updates left this month, and goes on without them", async ({ page }) => {
  let asked = 0;
  await page.route("**/api/ably/token", (route) => {
    asked++;
    return route.fulfill({ status: 409, json: { refusal: "live-full" } });
  });
  await page.goto("/sign-in");
  await page.getByLabel("Email").fill("avery@usuals.example");
  await page.getByLabel("Password").fill("only-for-tests");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { level: 1, name: "thursday-run" })).toBeVisible();
  await expect(page.getByText("Live updates are paused until next month.")).toBeVisible();
  const text = `Without live updates ${crypto.randomUUID().slice(0, 8)}`;
  await page.getByRole("textbox", { name: /^Message / }).fill(text);
  await page.keyboard.press("Enter");
  await expect(page.getByRole("article").filter({ hasText: text })).toBeVisible();
  await expect(page.getByText("Sending")).toHaveCount(0);
  // It doesn't go on asking.
  const before = asked;
  await page.waitForTimeout(5_000);
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  expect(asked).toBe(before);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-${page.viewportSize()!.width}.png` });
});
