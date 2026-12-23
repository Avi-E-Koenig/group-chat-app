import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { choose } from "./actions";

// As a guest: the sample has threads, and the script adds a reply to one of them.
const RUN = "/guest/club_run/ch_run_thursday_run";
const isPhone = (page: Page) => page.viewportSize()!.width < 760;
const messages = (page: Page) => page.getByRole("list", { name: "Messages", exact: true });
const thread = (page: Page) => page.getByRole("region", { name: /^Thread/ });
const replies = (page: Page) => thread(page).getByRole("list", { name: "Thread" });
/** The two buttons share this, and one is hidden. */
const close = (page: Page) => thread(page).getByRole("button", { name: isPhone(page) ? "Back to #" : "Close thread" });
const summary = (page: Page) => messages(page).getByRole("button", { name: /^4 replies/ });
const parent = (page: Page) =>
  messages(page)
    .getByRole("article")
    .filter({ has: page.getByRole("button", { name: /^4 replies/ }) });

test("opens a thread from its summary, and gives the focus back", async ({ page }) => {
  await page.goto(RUN);
  await summary(page).click();
  await expect(page).toHaveURL(`${RUN}/m_0025`);
  await expect(replies(page).getByRole("article")).toHaveCount(5);
  await expect(replies(page).getByRole("article").nth(2)).toContainText("The 6:00s. Dele has the 5:30s");
  await expect(replies(page)).toContainText("4 replies");
  await expect(thread(page)).toHaveAccessibleName(/^Thread: replies to \S/);
  await expect(close(page)).toBeFocused();
  // They are in the thread, and nowhere in the channel.
  await expect(messages(page)).not.toContainText("The 6:00s. Dele has the 5:30s");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);

  await close(page).click();
  await expect(thread(page)).toHaveCount(0);
  await expect(page).toHaveURL(RUN);
  await expect(summary(page)).toBeFocused();
  await expect(summary(page)).toBeInViewport();

  await page.goBack();
  await expect(replies(page)).toBeVisible();
  await page.goForward();
  await expect(thread(page)).toHaveCount(0);
});

test("opens a thread from the message's actions", async ({ page }) => {
  await page.goto(RUN);
  await choose(parent(page), "Open thread");
  await expect(replies(page).getByRole("article")).toHaveCount(5);
  await expect(close(page)).toBeFocused();
});

test("works with only the keyboard", async ({ page }) => {
  test.skip(isPhone(page), "a phone has none");
  await page.goto(RUN);
  await parent(page).focus();
  for (let i = 0; i < 6 && !(await summary(page).evaluate((button) => button === document.activeElement)); i++)
    await page.keyboard.press("Tab");
  await expect(summary(page)).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(close(page)).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(replies(page).getByRole("article").last()).toBeFocused();
  await page.keyboard.press("Home");
  await expect(replies(page).getByRole("article").first()).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(summary(page)).toBeFocused();
});

test("an address leads straight to a thread, or to nothing", async ({ page }) => {
  await page.goto(`${RUN}/m_0025`);
  await expect(replies(page).getByRole("article")).toHaveCount(5);
  // A reply, one from another channel, and one that never was.
  for (const id of ["m_0027", "m_0039", "nothing"]) {
    await page.goto(`${RUN}/${id}`);
    await expect(thread(page)).toContainText("There’s nothing here for you");
  }
  await close(page).click();
  await expect(messages(page)).toBeVisible();
});

test("a reply arrives in the open thread, and its summary counts along", async ({ page }) => {
  await page.goto(`${RUN}/m_0025`);
  await expect(replies(page).getByRole("article")).toHaveCount(5);
  await expect(replies(page)).toContainText("Bought a head torch on the way home.", { timeout: 40_000 });
  await expect(replies(page)).toContainText("5 replies");
  await close(page).click();
  await expect(messages(page).getByRole("button", { name: /^5 replies/ })).toBeVisible();
  await expect(messages(page)).not.toContainText("Bought a head torch");
});

test("lies over the conversation where there is no room for a column", async ({ page }) => {
  test.skip(isPhone(page), "covers all of it there");
  const conversation = page.getByRole("region", { name: "#thursday-run" });
  await page.setViewportSize({ width: 1024, height: 768 });
  await page.goto(`${RUN}/m_0025`);
  await expect(replies(page)).toBeVisible();
  await expect(conversation).toHaveAttribute("inert");
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await page.mouse.click(300, 400);
  await expect(thread(page)).toHaveCount(0);
  await page.goBack();
  // The focus can't stay behind in what another width hides or covers.
  await page.setViewportSize({ width: 600, height: 800 });
  await thread(page).getByRole("button", { name: "Back to #" }).focus();
  await page.setViewportSize({ width: 1024, height: 768 });
  await expect(thread(page).getByRole("button", { name: "Close thread" })).toBeFocused();
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(replies(page)).toBeVisible();
  await expect(conversation).not.toHaveAttribute("inert");
  await conversation.getByRole("textbox").focus();
  await page.setViewportSize({ width: 1024, height: 768 });
  await expect(thread(page).getByRole("button", { name: "Close thread" })).toBeFocused();
});
