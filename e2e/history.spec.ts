import { expect, type Page, test } from "@playwright/test";

test.skip(
  Boolean(process.env.E2E_BASE_URL) || !process.env.ABLY_API_KEY,
  "needs the long channel of the test database",
);

const lap = (page: Page, n: number) =>
  page.getByRole("article").filter({ has: page.getByText(`Lap ${n}`, { exact: true }) });
const isPhone = (page: Page) => page.viewportSize()!.width < 760;
const link = (page: Page) => page.getByRole("link", { name: "lap-log" });
const messages = (page: Page) => page.getByRole("list", { name: "Messages" });

async function signIn(page: Page, email: string) {
  // An address of its own, or retries of other tests could use up the sign-in limit.
  const part = () => Math.floor(Math.random() * 254) + 1;
  await page.context().setExtraHTTPHeaders({ "x-forwarded-for": `10.${part()}.${part()}.${part()}` });
  await page.goto("/sign-in");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill("only-for-tests");
  await page.keyboard.press("Enter");
  if (isPhone(page)) await page.getByRole("button", { name: "Back to channels" }).click();
}

test("older messages load while scrolling up, and what you're reading stays put", async ({ page }) => {
  await signIn(page, "smoke@avi-koenig.dev");
  await link(page).click();
  await expect(lap(page, 240)).toBeInViewport();
  await expect(page.getByRole("article")).toHaveCount(50);

  // By keyboard. Home gets near the top, which loads more, and the message they're on stays in view.
  await lap(page, 240).focus();
  await page.keyboard.press("Home");
  await expect(lap(page, 191)).toBeFocused();
  await expect(page.getByRole("article")).toHaveCount(100);
  await expect(lap(page, 191)).toBeInViewport({ ratio: 1 });
  await page.keyboard.press("ArrowUp");
  await expect(lap(page, 190)).toBeFocused();

  // By scrolling. One jump to the top loads the next page, and then it takes another.
  await page.getByRole("button", { name: "Jump to latest" }).click();
  await expect(lap(page, 240)).toBeInViewport();
  for (const count of [150, 200, 240]) {
    await messages(page).evaluate((list) => list.parentElement!.scrollTo({ top: 0 }));
    await expect(page.getByRole("article")).toHaveCount(count);
  }
  await expect(page.getByRole("button", { name: "Load older messages" })).toBeHidden();

  // Being offline shows, and coming back clears it.
  await page.context().setOffline(true);
  await expect(page.getByText("You’re offline. New messages will wait.")).toBeVisible();
  await page.context().setOffline(false);
  await expect(page.getByText("You’re offline. New messages will wait.")).toBeHidden();
  await expect(page.getByText("Reconnecting…")).toBeHidden({ timeout: 15_000 });
});

// Reading changes the account's counts, so each of these has an account and a screen size to itself.
test("a channel opens at the first new message", async ({ page }) => {
  test.skip(!isPhone(page), "Billie is on a phone");
  await signIn(page, "billie@usuals.example");
  await expect(link(page)).toHaveAccessibleName(/99\+ unread/);
  await link(page).click();
  await expect(page.getByText("New messages", { exact: true })).toBeInViewport();
  await expect(lap(page, 121)).toBeInViewport();
  await expect(page.getByRole("heading", { level: 1 })).toBeInViewport({ ratio: 1 });
  await expect(lap(page, 240)).not.toBeInViewport();

  // Not read yet: they haven't seen the newest one.
  await page.getByRole("button", { name: "Back to channels" }).click();
  await expect(link(page)).toHaveAccessibleName(/99\+ unread/);
  await link(page).click();
  await expect(lap(page, 121)).toBeInViewport();
  await page.getByRole("button", { name: "99+ new messages" }).click();
  await expect(lap(page, 240)).toBeInViewport();
  await page.getByRole("button", { name: "Back to channels" }).click();
  await expect(link(page)).not.toHaveAccessibleName(/unread/);
  await page.reload();
  await expect(page.getByRole("link", { name: "thursday-run" })).toBeVisible();
  await expect(link(page)).not.toHaveAccessibleName(/unread/);
});

test("with a lot unread, it opens at the newest and a button leads to the first new one", async ({ page }) => {
  test.skip(isPhone(page), "Avery is at a desk");
  await signIn(page, "avery@usuals.example");
  await expect(link(page)).toHaveAccessibleName(/99\+ unread/);
  await link(page).click();
  await expect(lap(page, 240)).toBeInViewport();
  await page.getByRole("button", { name: "99+ new messages" }).click();
  await expect(lap(page, 1)).toBeFocused();
  await expect(lap(page, 1)).toBeInViewport();
  await expect(page.getByText("New messages", { exact: true })).toBeInViewport();
  await expect(page.getByRole("button", { name: "Jump to latest" })).toBeVisible();
});
