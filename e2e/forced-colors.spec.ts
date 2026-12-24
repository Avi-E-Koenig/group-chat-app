import { expect, test, type Locator } from "@playwright/test";

// Windows' contrast themes. They drop shadows, repaint borders and fills, and show outlines that are transparent.
test.use({ contextOptions: { forcedColors: "active" } });

const outline = (part: Locator) => part.evaluate((element) => getComputedStyle(element).outlineStyle);

test("shows the focus ring only on what has the focus", async ({ page }) => {
  await page.goto("/guest");
  const field = page.getByRole("textbox", { name: "Message #thursday-run" });
  const frame = page.locator(".focus-frame").filter({ has: field });
  await expect(field).toBeVisible();

  const ringed = () =>
    page
      .locator("a, button, input, textarea, [tabindex], .focus-frame")
      .evaluateAll((all) =>
        all
          .filter((element) =>
            [undefined, "::after"].some((part) => getComputedStyle(element, part).outlineStyle !== "none"),
          )
          .map((element) => element.outerHTML.slice(0, 120)),
      );
  expect(await ringed()).toEqual([]);

  await field.focus();
  expect(await outline(frame)).toBe("solid");
  await page.keyboard.press("Tab");
  expect(await outline(frame)).toBe("none");
  expect(await outline(page.locator(":focus"))).toBe("solid");
});

test("sets the pressed button apart from the others", async ({ page }) => {
  await page.goto("/guest");
  const going = page.getByRole("button", { name: "I’m going" });
  const fill = () => going.evaluate((element) => getComputedStyle(element).backgroundColor);
  await expect(going).toHaveAttribute("aria-pressed", "false");
  const before = await fill();
  await going.click();
  await expect(going).toHaveAttribute("aria-pressed", "true");
  // It fades in.
  await expect.poll(fill).not.toBe(before);
  // No plate behind its words, which would be white on white.
  expect(await going.evaluate((element) => getComputedStyle(element).forcedColorAdjust)).toBe("none");
});
