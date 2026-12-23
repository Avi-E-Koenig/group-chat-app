import AxeBuilder from "@axe-core/playwright";
import { type Browser, expect, type Page, test } from "@playwright/test";
import { stayOffline } from "./offline";

test.skip(Boolean(process.env.E2E_BASE_URL), "renames an account");

const DESK = { width: 1280, height: 800 };
const PHONE = { width: 375, height: 740 };

async function signIn(browser: Browser, email: string, path: string, { viewport = DESK, live = true } = {}) {
  // An address of its own, because the whole run together is near the sign-in limit.
  const extraHTTPHeaders = { "x-forwarded-for": `10.8.${Math.floor(Math.random() * 254)}.7` };
  const context = await browser.newContext({ viewport, extraHTTPHeaders });
  if (!live) await stayOffline(context);
  const page = await context.newPage();
  await page.goto("/sign-in");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill("only-for-tests");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { level: 1, name: "thursday-run" })).toBeVisible();
  await page.goto(path);
  return page;
}

const avatar = (page: Page) => page.getByRole("main").locator("form img").first();

test("a new name and avatar show in every open tab of yours, and for others once they look again", async ({
  browser,
  viewport,
}) => {
  test.skip(!process.env.ABLY_API_KEY, "needs Ably");
  // One run covers both sizes: the second tab is a phone. Two at once would rename the same account.
  test.skip(viewport!.width < 760, "runs once");
  // Other tests use this account too, but none of them looks at its name.
  const email = "smoke@avi-koenig.dev";
  const name = `Robin ${crypto.randomUUID().slice(0, 8)}`;
  const desk = await signIn(browser, email, "/app");
  const phone = await signIn(browser, email, "/app/settings", { viewport: PHONE });
  const avery = await signIn(browser, "avery@usuals.example", "/app", { live: false });
  const members = async () => {
    await avery.getByRole("button", { name: /^\d+ members$/ }).click();
    return avery.getByRole("dialog");
  };

  // Into settings and through the form with only the keyboard.
  await expect(phone.getByRole("textbox", { name: "Name" })).not.toHaveValue(name);
  await desk.getByRole("link", { name: /Settings$/ }).focus();
  await desk.keyboard.press("Enter");
  await expect(desk).toHaveURL("/app/settings");
  await expect(desk.getByRole("heading", { level: 1, name: "Settings" })).toBeFocused();
  await expect(desk.getByText(email)).toBeVisible();
  const before = await avatar(desk).getAttribute("src");
  const field = desk.getByRole("textbox", { name: "Name" });
  await field.fill("   ");
  await field.press("Enter");
  await expect(desk.getByRole("main").getByRole("alert")).toHaveText("Your name can’t be empty.");
  await field.fill("");
  await field.pressSequentially(name + "x".repeat(70));
  await expect(field).toHaveValue((name + "x".repeat(70)).slice(0, 60));
  await field.fill(name);
  await desk.getByRole("button", { name: "Show twelve more" }).press("Enter");
  await expect(desk.getByRole("radio")).toHaveCount(12);
  await desk.getByRole("radio", { name: "Drawing 13" }).focus();
  await desk.keyboard.press("ArrowRight");
  await expect(desk.getByRole("radio", { name: "Drawing 14" })).toBeChecked();
  await desk.getByRole("button", { name: "Save" }).press("Enter");
  await expect(desk.getByRole("status").filter({ hasText: "Saved." })).toBeVisible();
  const after = await avatar(desk).getAttribute("src");
  expect(after).not.toBe(before);

  // The other device follows by itself, without a look or a reload.
  await expect(phone.getByRole("textbox", { name: "Name" })).toHaveValue(name);
  await expect(avatar(phone)).toHaveAttribute("src", after!);
  for (const page of [desk, phone]) {
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
    // Only the page's own part scrolls, and never sideways.
    const { width, height } = await page.evaluate(() => ({
      width: document.documentElement.scrollWidth - innerWidth,
      height: document.documentElement.scrollHeight - innerHeight,
    }));
    expect([width, height]).toEqual([0, 0]);
  }
  await phone.getByRole("link", { name: "Back to your clubs" }).click();
  await expect(phone.getByRole("heading", { level: 1, name: "thursday-run" })).toBeVisible();
  await desk.goBack();
  await expect(desk.getByText(`Signed in as ${name}`)).toBeVisible();

  await avery.reload();
  const person = (await members()).getByRole("listitem").filter({ hasText: name });
  await expect(person).toBeVisible();
  await expect(person.locator("img")).toHaveAttribute("src", after!);

  // The page can only change whoever is signed in.
  const session = await (await desk.request.get("/api/auth/get-session")).json();
  const patch = async (viewer: string, data: object) =>
    (await desk.request.patch("/api/profile", { headers: { "x-viewer": viewer }, data })).status();
  expect(await patch("someone-else", { name: "Hacked", avatarSeed: "x" })).toBe(401);
  expect(await patch(session.user.id, { name: "", avatarSeed: "x" })).toBe(400);
  expect(await patch(session.user.id, { name: "x".repeat(61), avatarSeed: "x" })).toBe(400);
  await Promise.all([desk, phone, avery].map((page) => page.context().close()));
});

test("guests have only notifications in their settings, and strangers sign in first", async ({ page }) => {
  await page.goto("/guest/settings");
  await expect(page.getByRole("heading", { level: 1, name: "Settings" })).toBeVisible();
  await expect(page.getByRole("main").getByRole("heading", { level: 2 })).toHaveText(["Notifications"]);
  await page.goto("/app/settings");
  await expect(page).toHaveURL("/sign-in");
});

test("muting a channel shows on your other device too", async ({ browser, viewport }) => {
  test.skip(!process.env.ABLY_API_KEY, "needs Ably");
  test.skip(viewport!.width < 760, "runs once");
  const email = "smoke@avi-koenig.dev";
  const [desk, other] = [
    await signIn(browser, email, "/app"),
    await signIn(browser, email, "/app", { viewport: PHONE }),
  ];
  // A phone's header has a mark instead of the bell, and the choices in the channel's details.
  const mark = other
    .locator("header")
    .filter({ has: other.getByRole("heading", { level: 1 }) })
    .getByRole("img", { name: "(muted)" });
  const choose = async (level: string) => {
    await desk
      .getByRole("main")
      .getByRole("button", { name: /^Notifications: / })
      .click();
    await desk.getByRole("dialog").getByRole("radio", { name: level }).click();
    await desk.getByRole("dialog").getByRole("button", { name: "Done" }).click();
  };

  await expect(other.getByRole("button", { name: /^Channel details/ })).toBeVisible();
  await expect(mark).toHaveCount(0);
  await choose("Muted");
  await expect(mark).toBeVisible();
  await choose("Everything");
  await expect(mark).toHaveCount(0);
  await Promise.all([desk, other].map((page) => page.context().close()));
});
