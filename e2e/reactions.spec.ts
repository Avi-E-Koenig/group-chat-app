import AxeBuilder from "@axe-core/playwright";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { touchAndHold } from "./actions";

// As a guest, who has the same screens and needs no account.
const isPhone = (page: Page) => page.viewportSize()!.width < 760;
const pill = (message: Locator, name: string) => message.getByRole("button", { name });
const axe = async (page: Page) => expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);

async function say(page: Page, text: string) {
  const field = page.getByRole("textbox", { name: "Message #thursday-run" });
  await field.fill(text);
  await field.press("Enter");
  const message = page.getByRole("article").filter({ hasText: text });
  await expect(message).not.toContainText("Sending");
  return message;
}

test.beforeEach(async ({ page }) => {
  await page.goto("/guest");
  await expect(page.getByRole("article").last()).toBeInViewport();
});

test("with only the keyboard: a quick one, one from the picker, and off again", async ({ page }) => {
  test.skip(isPhone(page), "a phone gets the sheet");
  const message = await say(page, "Keys only");
  await message.focus();
  await page.keyboard.press("Tab");
  await expect(message.getByRole("button", { name: "React with thumbs up" })).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(message.getByRole("button", { name: "React with face with tears of joy" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(pill(message, "1 face with tears of joy reaction")).toHaveAttribute("aria-pressed", "true");
  await axe(page);

  await message.getByRole("button", { name: "Choose an emoji" }).focus();
  await page.keyboard.press("Enter");
  const picker = page.getByRole("dialog", { name: "Choose an emoji" });
  const search = picker.getByRole("textbox", { name: "Search emoji by name" });
  await expect(search).toBeFocused();
  await expect(picker.getByRole("button", { name: "grinning face", exact: true })).toBeVisible();
  await axe(page);
  // The grid is one stop, and the arrows move in it.
  await page.keyboard.press("ArrowDown");
  await expect(picker.getByRole("button").first()).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowRight");
  const { x, y } = (await picker.locator(":focus").boundingBox())!;
  const first = (await picker.getByRole("button").first().boundingBox())!;
  expect(x).toBeGreaterThan(first.x);
  expect(y).toBeGreaterThan(first.y);
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("ArrowUp");
  await expect(search).toBeFocused();
  await page.keyboard.type("nothing by this name");
  await expect(picker.getByRole("status")).toHaveText("No emoji by that name.");
  await search.fill("party pop");
  await page.keyboard.press("Enter");
  await expect(picker).toHaveCount(0);
  await expect(pill(message, "1 party popper reaction")).toBeVisible();
  await expect(message).toBeFocused();

  // Taking the last one away leaves the focus on the message.
  await pill(message, "1 party popper reaction").press("Enter");
  await expect(pill(message, "1 party popper reaction")).toHaveCount(0);
  await expect(message).toBeFocused();
  await expect(message).toBeInViewport({ ratio: 1 });
});

test("copies a message as it reads", async ({ page, context }) => {
  test.skip(isPhone(page), "the same on both");
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const field = page.getByRole("textbox", { name: "Message #thursday-run" });
  await field.pressSequentially("@fran");
  await page.keyboard.press("Tab");
  await page.keyboard.type("hello");
  await page.keyboard.press("Enter");
  const message = page.getByRole("article").filter({ hasText: "hello" });
  await message.hover();
  await message.getByRole("button", { name: "More actions" }).click();
  await message.getByRole("menuitem", { name: "Copy text" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Copied" })).toBeAttached();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("@Fran Whitlock hello");
  await expect(message).toBeFocused();
});

test("holding a message on a touch screen opens its actions", async ({ page }) => {
  test.skip(!isPhone(page), "a desk has no touch");
  const message = await say(page, "Hold me");
  const sheet = page.getByRole("dialog");

  // A scroll and a tap are something else.
  await touchAndHold(page, message, { drag: 40 });
  await expect(sheet).toHaveCount(0);
  await message.tap();
  await expect(sheet).toHaveCount(0);

  await touchAndHold(page, message);
  await expect(sheet).toHaveAccessibleName("Your message");
  await expect(sheet).toContainText("Hold me");
  await expect(sheet).toBeInViewport({ ratio: 1 });
  await axe(page);
  for (const button of await sheet.getByRole("button").all()) {
    const { width, height } = (await button.boundingBox())!;
    expect(Math.min(width, height)).toBeGreaterThanOrEqual(44);
  }
  // Beside it closes it, and so does Escape.
  await page.touchscreen.tap(180, 40);
  await expect(sheet).toHaveCount(0);
  await expect(message).toBeFocused();
  await touchAndHold(page, message);
  await page.keyboard.press("Escape");
  await expect(sheet).toHaveCount(0);

  await touchAndHold(page, message);
  await sheet.getByRole("button", { name: "React with fire" }).tap();
  await expect(sheet).toHaveCount(0);
  await expect(pill(message, "1 fire reaction")).toHaveAttribute("aria-pressed", "true");

  await touchAndHold(page, message);
  await sheet.getByRole("button", { name: "Choose an emoji" }).tap();
  await sheet.getByRole("button", { name: "Back", exact: true }).tap();
  await expect(sheet.getByRole("button", { name: "Choose an emoji" })).toBeFocused();
  await page.keyboard.press("Enter");
  await sheet.getByRole("textbox", { name: "Search emoji by name" }).fill("cake");
  await axe(page);
  await sheet.getByRole("button", { name: "birthday cake" }).tap();
  await expect(pill(message, "1 birthday cake reaction")).toBeVisible();

  await touchAndHold(page, message);
  await sheet.getByRole("button", { name: "Who reacted" }).tap();
  await expect(sheet.getByRole("heading", { level: 3 })).toHaveText([/fire/, /birthday cake/]);
  await sheet.getByRole("button", { name: "Close" }).tap();

  await touchAndHold(page, message);
  await sheet.getByRole("button", { name: "Edit message" }).tap();
  await expect(page.getByRole("textbox", { name: "Edit message" })).toBeFocused();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
});

test("a reaction further up doesn't move what you're reading", async ({ page }) => {
  test.skip(isPhone(page), "the same on both");
  for (let i = 1; i <= 25; i++) await say(page, `Line ${i}`);
  const above = page.getByRole("article").filter({ hasText: "Is the towpath lit" }).first();
  const reading = page.getByRole("article").filter({ hasText: "Line 2" }).first();
  // Reading with an earlier message out of view above.
  await reading.evaluate((row) => {
    const view = row.closest("ol")!.parentElement!;
    view.scrollTop += row.getBoundingClientRect().top - view.getBoundingClientRect().top - 5;
  });
  await expect(page.getByRole("button", { name: "Jump to latest" })).toBeVisible();
  const before = (await reading.boundingBox())!.y;
  const height = (await above.boundingBox())!.height;
  // Pressed without scrolling to it, as when it comes from someone else.
  await above.evaluate((row) => row.dispatchEvent(new FocusEvent("focusin", { bubbles: true })));
  await above
    .getByRole("button", { name: "React with raising hands" })
    .evaluate((button: HTMLElement) => button.click());
  await expect(above.getByRole("button", { name: /raising hands reaction/ })).toBeAttached();
  expect((await above.boundingBox())!.height).toBeGreaterThan(height);
  expect(Math.abs((await reading.boundingBox())!.y - before)).toBeLessThan(1);
});
