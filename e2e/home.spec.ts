import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

test.beforeEach(async ({ page }) => {
  await page.goto("/");
});

test("shows the pitch in the starter's display face", async ({ page }) => {
  const heading = page.getByRole("heading", { level: 1 });
  await expect(heading).toHaveText("Where your club talks between meet-ups");
  await expect(heading).toHaveCSS("font-family", /antonio/i);
  await expect(heading).toHaveCSS("font-weight", "700");
});

test("never scrolls sideways", async ({ page }) => {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});

test("reaches the guest view by keyboard, with visible focus", async ({ page }) => {
  await page.keyboard.press("Tab");
  const link = page.getByRole("link", { name: "Look around as a guest" });
  await expect(link).toBeFocused();
  await expect(link).toHaveCSS("outline-style", "solid");
});

test("has no detectable accessibility problems", async ({ page }) => {
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
});
