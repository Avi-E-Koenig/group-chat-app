import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { choose, replyTo } from "./actions";

// As a guest: the sample has threads, and the script adds a reply to one of them.
const RUN = "/guest/club_run/ch_run_thursday_run";
const isPhone = (page: Page) => page.viewportSize()!.width < 760;
const messages = (page: Page) => page.getByRole("list", { name: "Messages", exact: true });
const thread = (page: Page) => page.getByRole("region", { name: /^Thread/ });
const replies = (page: Page) => thread(page).getByRole("list", { name: "Thread" });
/** The two buttons share this, and one is hidden. */
const close = (page: Page) => thread(page).getByRole("button", { name: isPhone(page) ? "Back to #" : "Close thread" });
const field = (page: Page) => thread(page).getByRole("textbox", { name: "Reply in this thread" });
/** Where the focus goes. On a phone the field would bring up the keyboard. */
const first = (page: Page) => (isPhone(page) ? close(page) : field(page));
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
  await expect(first(page)).toBeFocused();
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
  await replyTo(parent(page));
  await expect(replies(page).getByRole("article")).toHaveCount(5);
  await expect(first(page)).toBeFocused();
});

test("a guest starts a thread, changes the reply and takes it back", async ({ page }) => {
  await page.goto(RUN);
  await page.getByRole("textbox", { name: "Message #thursday-run" }).fill("Who is bringing cake?");
  await page.keyboard.press("Enter");
  const message = messages(page).getByRole("article").filter({ hasText: "Who is bringing cake?" });
  await replyTo(message);
  await expect(replies(page).getByRole("article")).toHaveCount(1);
  await field(page).fill("Count me in");
  await page.keyboard.press("Enter");
  await expect(field(page)).toHaveValue("");
  const reply = replies(page).getByRole("article").last();
  await expect(reply).toContainText("Count me in");
  await expect(replies(page)).toContainText("1 reply");
  await expect(messages(page)).not.toContainText("Count me in");
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);

  await choose(reply, "Edit");
  await reply.getByRole("textbox", { name: "Edit message" }).fill("Count me out");
  await page.keyboard.press("Enter");
  await expect(reply).toContainText("Count me out");
  await expect(reply).toContainText("edited");
  await choose(reply, "Delete");
  await page.getByRole("dialog").getByRole("button", { name: "Delete" }).click();
  await expect(replies(page)).not.toContainText("1 reply");
  await close(page).click();
  await expect(messages(page).getByRole("button", { name: /^1 reply/ })).toHaveCount(0);
});

test("Escape closes the thread, but not over what they have written", async ({ page }) => {
  test.skip(isPhone(page), "a phone has none");
  await page.goto(RUN);
  await summary(page).click();
  await field(page).fill("Half a thought");
  await page.keyboard.press("Escape");
  await expect(field(page)).toHaveValue("Half a thought");
  await field(page).fill("");
  await page.keyboard.press("Escape");
  await expect(thread(page)).toHaveCount(0);
});

test("works with only the keyboard", async ({ page }) => {
  test.skip(isPhone(page), "a phone has none");
  await page.goto(RUN);
  await parent(page).focus();
  for (let i = 0; i < 6 && !(await summary(page).evaluate((button) => button === document.activeElement)); i++)
    await page.keyboard.press("Tab");
  await expect(summary(page)).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(field(page)).toBeFocused();
  await page.keyboard.press("Shift+Tab");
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

test("the action bar leaves the author's name free in a narrow window", async ({ page }) => {
  test.skip(isPhone(page), "a phone has no bar");
  await page.setViewportSize({ width: 375, height: 740 });
  await page.goto(RUN);
  await parent(page).hover();
  const bar = (await parent(page).getByRole("toolbar", { name: "Message actions" }).boundingBox())!;
  const name = (await parent(page).getByRole("heading").getByRole("button").boundingBox())!;
  expect(name.x + name.width).toBeLessThan(bar.x);
});
