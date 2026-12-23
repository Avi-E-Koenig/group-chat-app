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
