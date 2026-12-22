import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";

// As a guest, whose clubs are the same every time and need no account.
const channels = (page: Page, club = "Lockside Runners") => page.getByRole("navigation", { name: `${club} channels` });
const heading = (page: Page, name: string) => page.getByRole("heading", { level: 1, name });
const isPhone = (page: Page) => page.viewportSize()!.width < 760;
const toList = async (page: Page) => {
  await expect(page.getByRole("heading", { level: 1 }).first()).toBeAttached();
  if (isPhone(page)) await page.getByRole("button", { name: "Back to channels" }).click();
  await expect(channels(page).getByRole("link").first()).toBeVisible();
};

test("lists the main channel first and the others from A to Z", async ({ page }) => {
  await page.goto("/guest");
  await toList(page);
  const names = await channels(page).getByRole("list").first().getByRole("link").allInnerTexts();
  const plain = names.map((name) => name.replace(/^#\s*/, "").split("\n")[0]!.trim());
  expect(plain[0]).toBe("thursday-run");
  expect(plain.slice(1)).toEqual(plain.slice(1).toSorted((a, b) => a.localeCompare(b, "en")));
});

test("a club opens where you last were in it", async ({ page }) => {
  await page.goto("/guest");
  await toList(page);
  await channels(page).getByRole("link", { name: "routes" }).click();
  await expect(heading(page, "routes")).toBeVisible();
  // Back undoes that, and Forward does it again.
  await page.goBack();
  if (!isPhone(page)) await expect(heading(page, "thursday-run")).toBeVisible();
  await page.goForward();
  await expect(heading(page, "routes")).toBeVisible();
  await toList(page);
  const clubs = page.getByRole("navigation", { name: "Clubs", exact: true });
  await clubs.getByRole("link", { name: "Back Row" }).click();
  await expect(channels(page, "Back Row")).toBeVisible();
  await clubs.getByRole("link", { name: "Lockside Runners" }).click();
  await expect(channels(page).getByRole("link", { name: "routes" })).toHaveAttribute("aria-current", "page");
  if (!isPhone(page)) await expect(heading(page, "routes")).toBeVisible();
});

test("shows only what is unread, and where you are", async ({ page }) => {
  await page.goto("/guest");
  await toList(page);
  const all = await channels(page).getByRole("link").count();
  const toggle = channels(page).getByRole("button", { name: "Unread" });
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-pressed", "true");
  await expect(channels(page).getByRole("link", { name: "thursday-run" })).toBeVisible();
  expect(await channels(page).getByRole("link").count()).toBeLessThan(all);
  for (const link of await channels(page).getByRole("link").all()) {
    const isHere = (await link.getAttribute("aria-current")) === "page";
    if (!isHere) await expect(link).toHaveAccessibleName(/unread|new|mention|message/i);
  }
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await toggle.click();
  await expect(channels(page).getByRole("link")).toHaveCount(all);
});

test.describe("between a phone and a desktop", () => {
  test.skip(({ viewport }) => viewport!.width < 760, "sets its own size");
  test.use({ viewport: { width: 900, height: 740 } });
  const button = (page: Page) => page.getByRole("button", { name: /^Channels/ });

  test("the channel list opens over the conversation, by keyboard too", async ({ page }) => {
    await page.goto("/guest");
    await expect(heading(page, "thursday-run")).toBeVisible();
    await expect(channels(page)).toBeHidden();
    await button(page).focus();
    await page.keyboard.press("Enter");
    const current = channels(page).getByRole("link", { name: "thursday-run" });
    await expect(current).toBeFocused();
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);

    // Escape in a dialog on top closes only that.
    await channels(page)
      .getByRole("button", { name: /members$/ })
      .click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toBeHidden();
    await expect(channels(page)).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(channels(page)).toBeHidden();
    await expect(button(page)).toBeFocused();
  });

  test("it closes once you have chosen, clicked beside it or made room for it", async ({ page }) => {
    await page.goto("/guest");
    await button(page).click();
    await channels(page).getByRole("link", { name: "routes" }).click();
    await expect(heading(page, "routes")).toBeVisible();
    await expect(channels(page)).toBeHidden();
    await expect(button(page)).toBeFocused();

    await button(page).click();
    await page.mouse.click(850, 400);
    await expect(channels(page)).toBeHidden();

    await button(page).click();
    await page.setViewportSize({ width: 1280, height: 740 });
    await expect(button(page)).toBeHidden();
    await expect(channels(page)).toBeVisible();
    // Nothing is left inert.
    await page.getByRole("textbox", { name: "Message #routes" }).click();
    await page.setViewportSize({ width: 900, height: 740 });
    await expect(channels(page)).toBeHidden();
  });
});
