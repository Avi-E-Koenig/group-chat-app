import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { stayOffline } from "./offline";

const RUN = "/guest/club_run/ch_run_thursday_run";
const isPhone = (page: Page) => page.viewportSize()!.width < 760;
const dialog = (page: Page) => page.getByRole("dialog", { name: "Jump to" });
const field = (page: Page) => dialog(page).getByRole("combobox");
const found = (page: Page) =>
  dialog(page)
    .getByRole("group", { name: /^Messages in/ })
    .getByRole("option");
const target = (page: Page) => page.locator("article[aria-current=true]");
const messages = (page: Page) => page.getByRole("list", { name: "Messages", exact: true });
const latest = (page: Page) => page.getByRole("button", { name: "Jump to latest" });
const chosen = (page: Page) => dialog(page).locator('[aria-selected="true"]');

/** The shortcut works once the page's scripts have started. */
async function openSearch(page: Page) {
  await expect(async () => {
    if (!(await dialog(page).isVisible())) await page.keyboard.press("ControlOrMeta+k");
    await expect(field(page)).toBeFocused({ timeout: 500 });
  }).toPass();
}
const noViolations = async (page: Page) =>
  expect((await new AxeBuilder({ page }).analyze()).violations.map(({ id, nodes }) => [id, nodes[0]?.html])).toEqual(
    [],
  );
const fitsAcross = async (page: Page) =>
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);

test("finds a message and opens it among its neighbors, with only the keyboard", async ({ page }) => {
  await page.goto("/guest/club_run/ch_run_race_day");
  await openSearch(page);
  await field(page).fill("fleece bri");
  await expect(found(page)).toHaveCount(1);
  await expect(found(page)).toContainText("Who left a blue fleece on the bridge?");
  await expect(found(page).locator("mark")).toHaveText(["fleece", "bridge"]);
  await expect(dialog(page).getByRole("status")).toHaveText("0 places and 1 message found");
  await noViolations(page);
  await fitsAcross(page);

  await page.keyboard.press("Enter");
  await expect(dialog(page)).toBeHidden();
  await expect(page).toHaveURL(/ch_run_thursday_run\?message=m_\d+$/);
  await expect(target(page)).toContainText("Who left a blue fleece");
  await expect(target(page)).toBeFocused();
  await expect(target(page)).toBeInViewport({ ratio: 1 });
  await noViolations(page);
  await fitsAcross(page);
  await page.keyboard.press("ArrowDown");
  await expect(messages(page).getByRole("article").filter({ hasText: "looking for that since August" })).toBeFocused();

  await latest(page).focus();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(RUN);
  await expect(target(page)).toHaveCount(0);
  await expect(messages(page).locator(":focus")).toBeVisible();
  await page.goBack();
  await expect(target(page)).toBeFocused();
});

test("the arrow keys go from the places on to the messages", async ({ page }) => {
  await page.goto(RUN);
  await openSearch(page);
  await field(page).fill("race");
  await expect(found(page).first()).toBeVisible();
  await expect(chosen(page)).toContainText("race-day");
  await page.keyboard.press("ArrowUp");
  await expect(found(page).last()).toHaveAttribute("aria-selected", "true");
  await expect(found(page).last()).toBeInViewport({ ratio: 1 });
  await page.keyboard.press("ArrowDown");
  await expect(chosen(page)).toContainText("race-day");
});

test("a reply opens in its thread", async ({ page }) => {
  await page.goto(RUN);
  await openSearch(page);
  await field(page).fill("dele 5:30");
  await expect(found(page).first()).toContainText("#thursday-run, in a thread");
  await found(page).first().click();
  await expect(page).toHaveURL(`${RUN}/m_0025?message=${new URL(page.url()).searchParams.get("message")}`);
  const thread = page.getByRole("region", { name: /^Thread/ });
  await expect(thread.locator("article[aria-current=true]")).toContainText("Dele has the 5:30s");
  await expect(thread.locator("article[aria-current=true]")).toBeFocused();
  await expect(thread.getByRole("article")).toHaveCount(5);
  await noViolations(page);
  await fitsAcross(page);
  // Writing goes on where the thread is now.
  await thread.getByRole("textbox").fill("Found it");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(`${RUN}/m_0025`);
  await expect(thread.getByRole("article").last()).toContainText("Found it");
  await expect(thread.getByRole("article").last()).toBeInViewport();
  await expect(thread.getByRole("textbox")).toBeFocused();
});

test("says so when nothing fits, also for the name of a channel that is private", async ({ page }) => {
  await page.goto("/guest/club_film/ch_film_friday_film");
  await openSearch(page);
  // A message they can read says that the receipts are in there.
  await field(page).fill("receipts");
  await expect(found(page)).toContainText("Receipts are in private channel.");
  for (const nothing of ["receipts committee", "nosuchword"]) {
    await field(page).fill(nothing);
    await expect(dialog(page)).toContainText("No messages in Back Row match. Try fewer words");
    await expect(dialog(page).getByRole("option")).toHaveCount(0);
  }
  await noViolations(page);
});

test("a message that isn't there says the same wherever it isn't", async ({ page }) => {
  for (const path of [
    "ch_run_thursday_run?message=nope",
    "ch_run_thursday_run/m_0025?message=nope",
    "ch_run_committee?message=m_0001",
    "nope?message=m_0001",
  ]) {
    await page.goto(`/guest/club_run/${path}`);
    await expect(page.getByText("This message isn’t available")).toBeVisible();
  }
  await page.goto("/guest/club_run/ch_run_thursday_run?message=nope");
  await expect(page.getByRole("button", { name: "Go to the latest messages" })).toBeFocused();
  await noViolations(page);
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(RUN);
  await expect(messages(page).getByRole("article").first()).toBeVisible();
});

test("looking at an earlier message reads nothing", async ({ page }) => {
  test.skip(isPhone(page), "the badges are on another screen there");
  await page.goto("/guest/club_run/ch_run_race_day");
  const channels = page.getByRole("navigation", { name: "Lockside Runners channels" });
  const routes = channels.getByRole("link", { name: "routes" });
  await expect(routes).toHaveAccessibleName(/mention/);
  await openSearch(page);
  await field(page).fill("reservoir summer");
  await expect(found(page)).toContainText("#routes");
  await page.keyboard.press("Enter");
  await expect(target(page)).toBeFocused();
  // Down to the end, where the unread ones are.
  await messages(page).evaluate((list) => list.parentElement!.scrollTo({ top: list.parentElement!.scrollHeight }));
  await expect(messages(page).getByRole("article").last()).toBeInViewport();
  await page.waitForTimeout(1500);
  // The list has no badge for the channel that is open.
  await channels.getByRole("link", { name: "race-day" }).click();
  await expect(routes).toHaveAccessibleName(/mention/);
  // The live list does read them.
  await routes.click();
  await expect(messages(page).getByRole("article").last()).toBeInViewport();
  await page.waitForTimeout(500);
  await channels.getByRole("link", { name: "race-day" }).click();
  await expect(routes).not.toHaveAccessibleName(/mention/);
});

test("a reply opened next to its channel doesn't read the channel", async ({ page }) => {
  test.skip(isPhone(page), "the thread covers the channel there");
  await page.setViewportSize({ width: 1440, height: 800 });
  const channels = page.getByRole("navigation", { name: "Lockside Runners channels" });
  const thursday = channels.getByRole("link", { name: "thursday-run" });
  const away = () => channels.getByRole("link", { name: "race-day" }).click();
  await page.goto("/guest/club_run/ch_run_race_day");
  await expect(thursday).toHaveAccessibleName(/unread/);
  await openSearch(page);
  await field(page).fill("dele 5:30");
  await found(page).first().click();
  await expect(target(page)).toBeFocused();
  await expect(messages(page).getByRole("article").last()).toBeInViewport();
  await page.waitForTimeout(1000);
  await away();
  await expect(thursday).toHaveAccessibleName(/unread/);

  // Once they are done with that reply, the channel next to it counts as read again.
  await page.goBack();
  await expect(target(page)).toBeFocused();
  await latest(page).last().click();
  await expect(target(page)).toHaveCount(0);
  await messages(page).evaluate((list) => list.parentElement!.scrollTo({ top: list.parentElement!.scrollHeight }));
  await page.waitForTimeout(500);
  await away();
  await expect(thursday).not.toHaveAccessibleName(/unread/);
});

test("Back to another club leaves nothing of the first one's results", async ({ page }) => {
  await page.goto("/guest/club_film/ch_film_friday_film");
  await openSearch(page);
  await field(page).fill("thursday-run");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(RUN);
  // The address changes first, and the dialog starts over with the club.
  await expect(page.getByRole("heading", { level: 1, name: "thursday-run" })).toBeVisible();
  await openSearch(page);
  await field(page).fill("fleece");
  await expect(found(page)).toHaveCount(1);
  await page.goBack();
  await expect(page).toHaveURL(/ch_film_friday_film$/);
  await expect(field(page)).toBeFocused();
  await expect(field(page)).toHaveValue("");
  await expect(found(page)).toHaveCount(0);
  await field(page).fill("receipts");
  await page.keyboard.press("ArrowDown");
  await expect(found(page)).toHaveCount(1);
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/club_film\/ch_film_friday_film\?message=/);
  await expect(target(page)).toContainText("Receipts");
});

test("says so when there is too much to look for", async ({ page }) => {
  await page.goto(RUN);
  await openSearch(page);
  for (const text of ["a b c d e f g h i j k", "x".repeat(65), "fleece ".repeat(40)]) {
    await field(page).fill("fleece");
    await expect(found(page)).toHaveCount(1);
    await field(page).fill(text);
    await expect(dialog(page).getByRole("alert")).toContainText("Use at most 10 words of up to 64 characters");
    await expect(found(page)).toHaveCount(0);
  }
  await noViolations(page);
  await fitsAcross(page);
});

test("a search button is there where the channel list isn't", async ({ page }) => {
  await page.goto(RUN);
  const button = page.getByRole("button", { name: "Search", exact: true });
  if (!isPhone(page)) {
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    return expect(button).toBeHidden();
  }
  await button.tap();
  await field(page).fill("fleece");
  await found(page).first().tap();
  await expect(target(page)).toContainText("fleece");
  await expect(target(page)).toBeInViewport({ ratio: 1 });
});

test.describe("in a long channel", () => {
  test.skip(Boolean(process.env.E2E_BASE_URL), "needs the long channel of the test database");
  test.beforeEach(({ context }) => stayOffline(context));
  const lap = (page: Page, n: number) =>
    messages(page)
      .getByRole("article")
      .filter({ has: page.getByText(`Lap ${n}`, { exact: true }) });

  test("a member goes both ways from an old message, and back to the newest", async ({ page }) => {
    const part = () => Math.floor(Math.random() * 254) + 1;
    await page.context().setExtraHTTPHeaders({ "x-forwarded-for": `10.${part()}.${part()}.${part()}` });
    await page.goto("/sign-in");
    await page.getByLabel("Email").fill("smoke@avi-koenig.dev");
    await page.getByLabel("Password").fill("only-for-tests");
    await page.keyboard.press("Enter");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();

    await openSearch(page);
    const asked = page.waitForRequest(/\/api\/clubs\/[^/]+\/search$/);
    await field(page).fill("lap");
    await expect(found(page)).toHaveCount(21);
    // The server refuses too much as well, for whoever asks it without this page.
    const request = await asked;
    const headers = { "x-viewer": (await request.headerValue("x-viewer"))! };
    const ask = async (text: string) => (await page.request.post(request.url(), { headers, data: { text } })).status();
    expect(await ask("lap")).toBe(200);
    for (const text of ["a b c d e f g h i j k", "x".repeat(65), "lap ".repeat(60)]) expect(await ask(text)).toBe(400);
    await expect(found(page).first()).toContainText("Lap 240");
    await found(page).last().click();
    await expect(found(page)).toHaveCount(41);
    await field(page).fill("lap 100");
    await expect(found(page)).toHaveCount(1);
    await page.keyboard.press("Enter");
    await expect(lap(page, 100)).toBeFocused();
    await expect(lap(page, 100)).toBeInViewport({ ratio: 1 });
    await expect(lap(page, 240)).toHaveCount(0);

    // What they are reading stays put while more comes in on either side.
    const scroll = (to: "top" | "bottom") =>
      messages(page).evaluate((list, to) => {
        list.parentElement!.scrollTo({ top: to === "top" ? 0 : list.parentElement!.scrollHeight });
      }, to);
    await scroll("bottom");
    await expect(lap(page, 126)).toHaveCount(1);
    await expect(lap(page, 125)).toBeInViewport();
    await scroll("top");
    await expect(lap(page, 60)).toHaveCount(1);
    await expect(lap(page, 100)).toHaveCount(1);
    for (let n = 0; n < 6 && (await lap(page, 240).count()) === 0; n++) {
      await scroll("bottom");
      await page.waitForTimeout(300);
    }
    await expect(lap(page, 240)).toHaveCount(1);
    await expect(page.getByRole("button", { name: "Load newer messages" })).toHaveCount(0);

    await page.reload();
    await expect(lap(page, 100)).toBeInViewport({ ratio: 1 });
    await latest(page).click();
    await expect(lap(page, 240)).toBeInViewport();
    await expect(lap(page, 100)).toHaveCount(0);
    await expect(page).not.toHaveURL(/message=/);
  });
});
