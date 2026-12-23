import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { planMeetup } from "./actions";

// As a guest, who has the same screens and needs no account. The sample's run is always 45 minutes away.
const row = (page: Page) => page.getByRole("region", { name: "Next meet-up" });
const axe = async (page: Page) => {
  // Halfway through changing its color, a button has too little contrast.
  await expect
    .poll(() => page.evaluate(() => document.getAnimations().filter((item) => item instanceof CSSTransition).length))
    .toBe(0);
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
};
const open = async (page: Page, channel = "ch_run_thursday_run") => {
  await page.goto(`/guest/club_run/${channel}`);
  await expect(page.getByRole("article").last()).toBeVisible();
};

test("plans one in a channel without any, changes it and cancels it, with only the keyboard", async ({ page }) => {
  await open(page, "ch_run_routes");
  await row(page).getByRole("button", { name: "Plan a meet-up" }).focus();
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByLabel("Title")).toBeFocused();
  await axe(page);
  await planMeetup(page, "Flat loop");
  // The button that led here is gone.
  const title = row(page).getByRole("button", { name: "Flat loop" });
  await expect(title).toBeFocused();
  await expect(row(page)).toContainText("1 going");
  await axe(page);

  await page.keyboard.press("Enter");
  await expect(dialog).toContainText("Planned by you");
  await axe(page);
  await dialog.getByRole("button", { name: "Edit" }).press("Enter");
  await expect(dialog.getByLabel("Place")).toHaveValue("Brindley Bridge");
  await dialog.getByLabel("Title").fill("Hilly loop");
  await page.keyboard.press("Enter");
  await expect(dialog.getByRole("heading", { name: "Hilly loop" })).toBeVisible();

  await dialog.getByRole("button", { name: "Cancel the meet-up" }).press("Enter");
  await dialog.getByRole("button", { name: "Cancel the meet-up" }).press("Enter");
  await expect(dialog.getByRole("alert")).toHaveText("Say why, so people know.");
  await dialog.getByLabel("Reason").fill("Storm");
  await page.keyboard.press("Enter");
  await expect(row(page)).toContainText("Canceled. Storm");
  await expect(row(page).getByRole("button", { name: "Plan the next one" })).toBeFocused();
  await axe(page);
});

test("says why a date can't be used, and keeps what was filled in", async ({ page }) => {
  await open(page, "ch_run_routes");
  await row(page).getByRole("button", { name: "Plan a meet-up" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Title").fill("Long view");
  await dialog.getByLabel("Date").fill("2040-01-01");
  await dialog.getByLabel("Start time").fill("10:00");
  await dialog.getByLabel("Place").fill("The bridge");
  await dialog.getByLabel("Distance").fill("5 km");
  await dialog.getByRole("button", { name: "Plan it" }).click();
  await expect(dialog.getByRole("alert")).toContainText("more than a year ahead");
  await expect(dialog.getByLabel("Title")).toHaveValue("Long view");
});

test("counts down, and says went once it has started", async ({ page }) => {
  await page.clock.install();
  await open(page);
  await expect(row(page)).toContainText(/in 4[45] min/i);
  await page.clock.runFor("10:00");
  await expect(row(page)).toContainText(/in 3[45] min/i);
  // As if the computer had been asleep. Someone else has said they are going by then.
  await page.clock.fastForward("40:00");
  await expect(row(page)).toContainText("12 went");
  await expect(row(page).getByRole("button", { name: "Plan the next one" })).toBeVisible();
  await axe(page);
});

test("lists who is going, and lets nobody but its organizer or staff change it", async ({ page }) => {
  await open(page);
  await row(page).getByRole("button", { name: "11 going" }).click();
  const dialog = page.getByRole("dialog", { name: "Canal loop to Lock 17" });
  await expect(dialog).toContainText("Brindley Bridge");
  await expect(dialog.getByRole("list", { name: "Going" }).getByRole("listitem")).toHaveCount(11);
  await expect(dialog.getByRole("button", { name: "Edit" })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(row(page).getByRole("button", { name: "11 going" })).toBeFocused();
});

test("says they're going with one key, reads the count out, and hears of others", async ({ page }) => {
  await page.clock.install();
  await open(page);
  const button = row(page).getByRole("button", { name: "I’m going" });
  await expect(button).toHaveAttribute("aria-pressed", "false");
  await button.press("Space");
  await expect(button).toHaveAttribute("aria-pressed", "true");
  await expect(button).toBeFocused();
  await expect(row(page).getByRole("status")).toHaveText("You’re going. 12 going.");
  await expect(row(page).getByRole("button", { name: "12 going" })).toBeVisible();
  await axe(page);

  await row(page).getByRole("button", { name: "12 going" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("list", { name: "Going" }).getByRole("listitem").first()).toContainText("(you)");
  await page.clock.runFor("00:30");
  await expect(dialog.getByRole("heading", { name: "13 going" })).toBeVisible();
  await dialog.getByRole("button", { name: "I’m going" }).click();
  await expect(dialog.getByRole("status")).toHaveText("You’re not going. 12 going.");
  await expect(dialog.getByRole("list", { name: "Going" }).getByRole("listitem")).toHaveCount(12);
});

test("shows each club's next one in the switcher", async ({ page }) => {
  await page.goto("/guest/club_run");
  await expect(page.getByRole("link", { name: /Lockside Runners.*Next meet-up: (Today|Tonight)/ })).toBeVisible();
  await expect(page.getByRole("link", { name: /Couch Co-op.*Next meet-up/ })).toBeVisible();
});

test.describe("somewhere else", () => {
  test.use({ timezoneId: "Asia/Tokyo" });
  test("keeps the meet-up's own time, and adds theirs", async ({ page }) => {
    await open(page);
    await expect(
      row(page)
        .getByText(/\d\d:\d\d for you/)
        .filter({ visible: true }),
    ).toHaveCount(1);
  });
});
