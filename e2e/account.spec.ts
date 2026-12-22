import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { linkFrom, newEmail, PASSWORD, signUp } from "./mailbox";

// A deployed site allows five new accounts an hour, and these would use them up.
test.skip(Boolean(process.env.E2E_BASE_URL), "creates accounts");

// Its own address for each test, or together they would hit the sign-up limit.
test.beforeEach(async ({ context }) => {
  const part = () => Math.floor(Math.random() * 254) + 1;
  await context.setExtraHTTPHeaders({ "x-forwarded-for": `10.${part()}.${part()}.${part()}` });
});

async function signIn(page: Page, email: string, password: string) {
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.keyboard.press("Enter");
}

test("signs up, out and in again with only the keyboard", async ({ page }) => {
  const email = newEmail();
  await page.goto("/sign-up");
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
  const other = await (await context.browser()!.newContext({ baseURL })).newPage();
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

test("a new password signs out every device, and cuts off its open tab", async ({ page, context }) => {
  test.skip(!process.env.ABLY_API_KEY, "needs Ably");
  const { email } = await signUp(context.request, "Ann Example");
  // In use elsewhere, for example by whoever took the old password.
  // The page looks at its clubs again once it is connected. Before that, it would notice by itself.
  const connected = page.waitForResponse("**/api/clubs");
  await page.goto("/app");
  await connected;

  const own = await (await context.browser()!.newContext({ baseURL: new URL(page.url()).origin })).newPage();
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
  await expect(page.getByText("Signed in as Ann Example")).toBeAttached();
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
  "/sign-up",
  "/forgot-password",
  "/choose-password#token=a",
  "/choose-password",
  "/privacy",
]) {
  test(`${path} is accessible and never scrolls sideways`, async ({ page }) => {
    await page.goto(path);
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  });
}
