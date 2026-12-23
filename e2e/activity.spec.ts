import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { clubOfTwo } from "./members";

const isPhone = (page: Page) => page.viewportSize()!.width < 760;
const entry = (page: Page) =>
  page.getByRole("navigation", { name: "Clubs", exact: true }).getByRole("link", { name: /^Activity/ });
const rows = (page: Page) => page.getByRole("main").getByRole("list", { name: "Activity" }).getByRole("listitem");
const target = (page: Page) => page.locator("article[aria-current=true]");
const title = (page: Page) => page.getByRole("heading", { name: "Activity", level: 1 });

async function isSound(page: Page) {
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
}
/** As when they come back to the tab. These pages are offline, so nothing tells them. */
const wake = (page: Page) => page.evaluate(() => void window.dispatchEvent(new Event("focus")));

test("a guest finds who mentioned them, and it stays new until they read it there", async ({ page }) => {
  await page.goto("/guest/club_run");
  if (!isPhone(page)) await page.goto("/guest/activity");
  else await entry(page).click();
  await expect(page).toHaveTitle("Activity · Usuals");
  await expect(title(page)).toBeFocused();
  await expect(entry(page)).toHaveAccessibleName(/^Activity, \d+ new$/);
  await expect(entry(page)).toHaveAttribute("aria-current", "page");
  // One from each club.
  await expect(rows(page)).toHaveCount(4);
  const row = rows(page).filter({ hasText: "routes" }).getByRole("link");
  await expect(row).toHaveAccessibleName(/^New: .+ mentioned you ?, .+Lockside Runners · #routes ?: @Guest welcome!/);
  await isSound(page);

  // By keyboard, which leads to the message itself.
  await row.press("Enter");
  await expect(page).toHaveURL(/\/club_run\/ch_run_routes\?message=m_/);
  await expect(target(page)).toBeFocused();
  await page.goBack();
  // Looking at one message isn't reading the channel.
  await expect(row).toHaveAccessibleName(/^New: /);
  await page.getByRole("link", { name: "Back to your clubs" }).click();
  if (isPhone(page)) await page.getByRole("button", { name: "Back to channels" }).click();
  await page
    .getByRole("navigation", { name: "Lockside Runners channels" })
    .getByRole("link", { name: "routes" })
    .click();
  await expect(page.getByRole("article").filter({ hasText: "welcome!" })).toBeVisible();
  if (isPhone(page)) await page.getByRole("button", { name: "Back to channels" }).click();
  await entry(page).click();
  await expect(row).toHaveAccessibleName(/^Fran Whitlock mentioned you/);
});

test("a member's rows lead to the message, and go when it does", async ({ browser, baseURL, viewport }) => {
  test.skip(Boolean(process.env.E2E_BASE_URL), "makes accounts");
  const { ann, ben, clubId, channelId } = await clubOfTwo({ browser, baseURL, viewport });
  const { page } = ben;
  await page.goto("/app/activity");
  await expect(page.getByText("Nothing yet. When someone mentions you")).toBeVisible();
  await expect(entry(page)).toHaveAccessibleName("Activity");
  await isSound(page);

  const messages = `/api/channels/${channelId}/messages`;
  const say = (body: string, from = ann, parentId?: string) =>
    from.send("post", messages, { clientMsgId: crypto.randomUUID(), body, ...(parentId && { parentId }) });
  expect(await say("Who brings towels?", ben)).toBe(200);
  expect(await say(`<@${ben.id}> the lido opens at six`)).toBe(200);
  expect(await say(`<@${ben.id}> never mind`)).toBe(200);
  const stored = (await ben.get(messages)).rows as { id: string; body: string }[];
  const idOf = (text: string) => stored.find(({ body }) => body.includes(text))!.id;
  const towels = idOf("towels");
  expect(await say("I have two", ann, towels)).toBe(200);
  const details = {
    ...{ title: "Night swim", place: "The lido", measure: "1 km", timeZone: "UTC" },
    startsLocal: new Date(Date.now() + 72 * 3_600_000).toISOString().slice(0, 16),
  };
  expect(await ann.send("post", `/api/channels/${channelId}/meetup`, details)).toBe(200);
  const meetup = `/api/meetups/${(await ann.get("/api/clubs")).clubs[0].channels[0].meetup.id}`;
  expect(await ben.send("put", `${meetup}/going`, { on: true })).toBe(200);
  expect(await ann.send("patch", meetup, { ...details, place: "The harbor" })).toBe(200);

  await wake(page);
  await expect(rows(page)).toHaveCount(4);
  await expect(entry(page)).toHaveAccessibleName("Activity, 4 new");
  await expect(rows(page).nth(0)).toContainText("Night swim has a new time or place");
  await expect(rows(page).nth(0)).toContainText("The harbor");
  await expect(rows(page).nth(1)).toContainText("Ann Quiet replied in one of your threads");
  await expect(rows(page).nth(3)).toContainText("@Ben Awake the lido opens at six");
  await isSound(page);

  // Deleted while the list is open.
  expect(await ann.send("delete", `/api/messages/${idOf("never mind")}`, {})).toBe(200);
  await wake(page);
  await expect(rows(page)).toHaveCount(3);
  await expect(page.getByText("never mind")).toHaveCount(0);

  await rows(page).nth(1).getByRole("link").click();
  await expect(page).toHaveURL(new RegExp(`/${channelId}/${towels}\\?message=`));
  await expect(target(page)).toContainText("I have two");
  await page.goBack();
  await rows(page).nth(0).getByRole("link").click();
  await expect(page).toHaveURL(new RegExp(`/${clubId}/${channelId}$`));
  await expect(page.getByRole("region", { name: "Next meet-up" })).toContainText("Night swim");
  // Seen there, and the mention above it was read with the channel.
  await expect.poll(async () => (await ben.get("/api/activity")).items[0].seen).toBe(true);
  const unreadHere = async () =>
    ((await ben.get("/api/unread")) as { channelId: string; count: number }[]).find((at) => at.channelId === channelId);
  await expect.poll(async () => (await unreadHere())?.count ?? 0).toBe(0);
  await page.goto("/app/activity");
  await expect(rows(page)).toHaveCount(3);
  await expect(rows(page).getByRole("link", { name: /^New: / })).toHaveCount(1);
  await expect(entry(page)).toHaveAccessibleName("Activity, 1 new");

  // Out of the club, and nothing of it is left on the page.
  expect(await ann.send("delete", `/api/clubs/${clubId}/members`, { personId: ben.id, resetLink: false })).toBe(200);
  await wake(page);
  await expect(rows(page)).toHaveCount(0);
  expect(await ben.get("/api/activity")).toEqual({ items: [], hasMore: false });
  expect(
    (await ben.context.request.get("/api/activity?before=soon&id=x", { headers: { "x-viewer": ben.id } })).status(),
  ).toBe(400);
  await Promise.all([ann, ben].map(({ context }) => context.close()));
});

test("quiet hours hide the badge and keep the rows", async ({ page }) => {
  await page.goto("/guest/settings");
  const time = (hours: number) => new Date(Date.now() + hours * 3_600_000).toTimeString().slice(0, 5);
  const [from, until] = [time(-1), time(1)];
  await expect(entry(page)).toHaveAccessibleName(/new$/);
  await page.getByLabel("From").fill(from);
  await page.getByLabel("Until").fill(until);
  await page.getByRole("button", { name: "Turn on quiet hours" }).click();
  await expect(entry(page)).toHaveAccessibleName("Activity");
  await entry(page).click();
  await expect(rows(page).getByRole("link", { name: /^New: / })).not.toHaveCount(0);
});

test("a list that doesn't load says so, and the rest comes on demand", async ({ browser, baseURL, viewport }) => {
  test.skip(Boolean(process.env.E2E_BASE_URL), "makes accounts");
  const { ann, ben, channelId } = await clubOfTwo({ browser, baseURL, viewport });
  const { page } = ben;
  for (let i = 1; i <= 32; i++) {
    const message = { clientMsgId: crypto.randomUUID(), body: `<@${ben.id}> length ${i}` };
    expect(await ann.send("post", `/api/channels/${channelId}/messages`, message)).toBe(200);
  }
  await page.route("**/api/activity", (route) => route.abort());
  await page.goto("/app/activity");
  await expect(page.getByRole("main").getByRole("alert")).toContainText("Your activity didn’t load.");
  await isSound(page);
  await page.unroute("**/api/activity");
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(rows(page)).toHaveCount(30);
  await page.getByRole("button", { name: "Show more" }).press("Enter");
  await expect(rows(page)).toHaveCount(32);
  await expect(rows(page).nth(30).getByRole("link")).toBeFocused();

  // Back leads to the row they came from, on the second page.
  const last = rows(page).nth(31).getByRole("link");
  await last.press("Enter");
  await expect(target(page)).toBeFocused();
  await page.goBack();
  await expect(rows(page)).toHaveCount(32);
  await expect(last).toBeFocused();
  await expect(last).toBeInViewport();
  await page.goForward();
  await expect(target(page)).toBeFocused();

  // Whoever goes elsewhere while the rest loads stays there.
  await page.route("**/api/activity?*", async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 500));
    await route.continue();
  });
  await page.goto("/app/activity");
  await page.getByRole("button", { name: "Show more" }).press("Enter");
  await rows(page).nth(29).getByRole("link").focus();
  await expect(rows(page)).toHaveCount(32);
  await expect(rows(page).nth(29).getByRole("link")).toBeFocused();
  await expect(page.getByRole("button", { name: "Show more" })).toHaveCount(0);
  await Promise.all([ann, ben].map(({ context }) => context.close()));
});
