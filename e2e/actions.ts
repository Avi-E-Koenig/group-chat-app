import { expect, type Locator, type Page } from "@playwright/test";

/** Opens a message's menu with the mouse. */
export async function openMenu(message: Locator): Promise<Locator> {
  await message.hover();
  await message.getByRole("button", { name: "More actions" }).click();
  const menu = message.getByRole("menu");
  await expect(menu).toBeVisible();
  return menu;
}

/** With the mouse, or by holding the message where there is none. */
export async function choose(message: Locator, action: string) {
  const page = message.page();
  if (await page.evaluate(() => matchMedia("(hover: hover)").matches)) {
    return (await openMenu(message)).getByRole("menuitem", { name: action }).click();
  }
  await touchAndHold(page, message);
  await page.getByRole("dialog").getByRole("button", { name: action }).tap();
}

/** Opens the message's thread. With the mouse there is a button for it on the message. */
export async function replyTo(message: Locator) {
  const canHover = await message.page().evaluate(() => matchMedia("(hover: hover)").matches);
  if (!canHover) return choose(message, "Reply in thread");
  await message.hover();
  await message.getByRole("button", { name: "Reply in thread" }).click();
}

/** The same with only the keyboard, from the message itself. */
export async function chooseByKeyboard(message: Locator, action: string) {
  const page = message.page();
  await message.focus();
  await page.keyboard.press("Tab");
  // It remembers where they were in it.
  await expect(message.getByRole("toolbar").locator(":focus")).toBeVisible();
  await page.keyboard.press("End");
  await expect(message.getByRole("button", { name: "More actions" })).toBeFocused();
  await page.keyboard.press("Enter");
  const item = message.getByRole("menuitem", { name: action });
  await expect(message.getByRole("menuitem").first()).toBeFocused();
  // As in any menu, the first letter goes there.
  await page.keyboard.press(action[0]!);
  await expect(item).toBeFocused();
  await page.keyboard.press("Enter");
}

/** A real finger, which Playwright can't hold down by itself. `drag` moves it before it is lifted. */
export async function touchAndHold(page: Page, target: Locator, { ms = 700, drag = 0 } = {}) {
  await target.scrollIntoViewIfNeeded();
  const box = (await target.boundingBox())!;
  const [x, y] = [box.x + box.width / 2, box.y + Math.min(box.height / 2, 20)];
  const session = await page.context().newCDPSession(page);
  const send = (type: "touchStart" | "touchMove" | "touchEnd", at?: number) =>
    session.send("Input.dispatchTouchEvent", { type, touchPoints: at === undefined ? [] : [{ x, y: at }] });
  await send("touchStart", y);
  if (drag) for (let step = 1; step <= 5; step++) await send("touchMove", y + (drag * step) / 5);
  await page.waitForTimeout(ms);
  await send("touchEnd");
  await session.detach();
}

/** Fills in the open form, for next week, and sends it. */
export async function planMeetup(page: Page, title: string) {
  const form = page.getByRole("dialog");
  await form.getByLabel("Title").fill(title);
  await form.getByLabel("Date").fill(new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10));
  await form.getByLabel("Start time").fill("19:00");
  await form.getByLabel("Place").fill("Brindley Bridge");
  await form.getByLabel("Distance").fill("8.2 km");
  await form.getByRole("button", { name: "Plan it" }).click();
  await expect(form).toBeHidden();
}
