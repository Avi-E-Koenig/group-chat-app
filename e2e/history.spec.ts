import { expect, test } from "@playwright/test";

test.skip(
  Boolean(process.env.E2E_BASE_URL) || !process.env.ABLY_API_KEY,
  "needs the long history of the test database",
);

test("older messages load while scrolling up, and what you're reading stays put", async ({ page }) => {
  await page.goto("/sign-in");
  await page.getByLabel("Email").fill("smoke@avi-koenig.dev");
  await page.getByLabel("Password").fill("only-for-tests");
  await page.keyboard.press("Enter");
  if (page.viewportSize()!.width < 760) await page.getByRole("button", { name: "Back to channels" }).click();
  await page.getByRole("link", { name: "race-day" }).click();

  const lap = (n: number) => page.getByRole("article").filter({ has: page.getByText(`Lap ${n}`, { exact: true }) });
  await expect(lap(120)).toBeInViewport();
  await expect(page.getByRole("article")).toHaveCount(50);

  // By keyboard. Home gets near the top, which loads more, and the message they're on stays in view.
  await lap(120).focus();
  await page.keyboard.press("Home");
  await expect(lap(71)).toBeFocused();
  await expect(page.getByRole("article")).toHaveCount(100);
  await expect(lap(71)).toBeInViewport({ ratio: 1 });
  await page.keyboard.press("ArrowUp");
  await expect(lap(70)).toBeFocused();

  // By scrolling, all the way to the start. One jump to the top is enough.
  await page.getByRole("button", { name: "Jump to latest" }).click();
  await expect(lap(120)).toBeInViewport();
  await page.getByRole("list", { name: "Messages" }).evaluate((list) => list.parentElement!.scrollTo({ top: 0 }));
  await expect(page.getByRole("button", { name: "Load older messages" })).toBeHidden();
  await expect(page.getByRole("article")).toHaveCount(130);

  // A refusal or a lost request can be tried again, and coming back online clears the notice.
  await page.context().setOffline(true);
  await expect(page.getByText("You’re offline. New messages will wait.")).toBeVisible();
  await page.context().setOffline(false);
  await expect(page.getByText("You’re offline. New messages will wait.")).toBeHidden();
  await expect(page.getByText("Reconnecting…")).toBeHidden({ timeout: 15_000 });
});
