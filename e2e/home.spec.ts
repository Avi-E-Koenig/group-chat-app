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
  // 640 is what a 1280 pixel window has left at 200% zoom.
  for (const width of [320, 375, 640, 768, 1100, 1440]) {
    await page.setViewportSize({ width, height: 740 });
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow, `at ${width}px`).toBeLessThanOrEqual(0);
  }
});

test("moves only the typing dots, and those not for long", async ({ page }) => {
  const rounds = await page.evaluate(() =>
    document.getAnimations().map((animation) => animation.effect!.getTiming().iterations),
  );
  expect(rounds).toEqual([3, 3, 3]);
});

test("goes from the start to a live club in one press", async ({ page }) => {
  await page.getByRole("main").getByRole("link", { name: "Try as guest" }).first().click();
  await expect(page).toHaveURL(/\/guest/);
  await expect(page.getByRole("article").first()).toBeAttached();
});

test("shows both ways in and the start of the picture on a small phone", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 667 });
  const main = page.getByRole("main");
  for (const name of ["Try as guest", "Sign up"]) {
    await expect(main.getByRole("link", { name }).first()).toBeInViewport({ ratio: 1 });
  }
  await expect(main.getByText("Canal loop to Lock 17")).toBeInViewport({ ratio: 1 });
});

test("can be used by keyboard in reading order, with visible focus", async ({ page }) => {
  for (const name of ["Sign in", "Try as guest", "Sign up", "Try as guest", "GitHub", "Privacy"]) {
    await page.keyboard.press("Tab");
    const focused = page.locator(":focus");
    await expect(focused).toHaveAccessibleName(name);
    await expect(focused).toHaveCSS("outline-style", "solid");
  }
});

test("keeps still for people who want less motion", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(page.locator(".typing-dots i").first()).toHaveCSS("animation-name", "none");
});

test("has no detectable accessibility problems", async ({ page }) => {
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
});
