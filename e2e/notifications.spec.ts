import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { clubOfTwo } from "./members";

// As a guest first: the same screens as a member's, and the sample has the same unread messages every time.
const RUN = "/guest/club_run/ch_run_thursday_run";
const isPhone = (page: Page) => page.viewportSize()!.width < 760;
const channel = (page: Page, name: string) =>
  page.getByRole("navigation", { name: "Lockside Runners channels" }).getByRole("link", { name });
const club = (page: Page) =>
  page.getByRole("navigation", { name: "Clubs", exact: true }).getByRole("link", { name: /^Lockside Runners/ });
const bell = (page: Page) => page.getByRole("main").getByRole("button", { name: /^Notifications: / });
const details = (page: Page) => page.getByRole("main").getByRole("button", { name: /^Channel details/ });
/** What opens a channel's three choices. A direct message has the bell at any width. */
const opener = (page: Page) => (isPhone(page) ? details(page) : bell(page));
/** Beside the title. The channel list has the same ones. */
const mark = (page: Page) =>
  page
    .getByRole("main")
    .locator("header")
    .filter({ has: page.getByRole("heading", { level: 1 }) })
    .getByRole("img", { name: "(muted)" });
const toList = async (page: Page) => {
  if (isPhone(page)) await page.getByRole("button", { name: "Back to channels" }).click();
  await expect(channel(page, "routes")).toBeVisible();
};
const weightOf = (page: Page, name: string) =>
  channel(page, name).evaluate((link) => Number(getComputedStyle(link).fontWeight));

async function isSound(page: Page) {
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  // Only a part of the page scrolls, and never sideways.
  const { scrollWidth, scrollHeight } = await page.evaluate(() => {
    const { scrollWidth, scrollHeight } = document.documentElement;
    return { scrollWidth: scrollWidth - innerWidth, scrollHeight: scrollHeight - innerHeight };
  });
  expect({ scrollWidth, scrollHeight }).toEqual({ scrollWidth: 0, scrollHeight: 0 });
}
async function setLevel(page: Page, level: string) {
  await opener(page).click();
  await page.getByRole("dialog").getByRole("radio", { name: level }).click();
  await expect(page.getByRole("dialog").getByRole("radio", { name: level })).toBeChecked();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: isPhone(page) ? "Close" : "Done" })
    .click();
}
/** The bell tells a channel's level. On a phone only a mark for "Muted" does, and the details have the rest. */
async function isAtLevel(page: Page, level: string) {
  await expect(opener(page)).toBeVisible();
  if (!isPhone(page)) return expect(bell(page)).toHaveAccessibleName(`Notifications: ${level}`);
  await expect(mark(page)).toHaveCount(level === "Muted" ? 1 : 0);
  await details(page).click();
  await expect(page.getByRole("dialog").getByRole("radio", { name: level })).toBeChecked();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
}
/** From and to so many hours from now, by the clock of this computer, which is also the browser's. */
async function setQuiet(page: Page, from: number, to: number) {
  const time = (hours: number) => {
    const at = new Date(Date.now() + hours * 3_600_000);
    return [at.getHours(), at.getMinutes()].map((part) => String(part).padStart(2, "0")).join(":");
  };
  // Once, because the minute can change meanwhile.
  const [start, end] = [time(from), time(to)];
  await page.getByLabel("From").fill(start);
  await page.getByLabel("Until").fill(end);
  await page.getByRole("button", { name: /^(Turn on|Save) quiet hours$/ }).click();
  await expect(page.getByRole("status").filter({ hasText: "Saved." })).toBeVisible();
  await expect(page.getByLabel("From")).toHaveValue(start);
  return end;
}

test("a channel shows as much as its level lets through", async ({ page }) => {
  await page.goto("/guest/club_run/ch_run_race_day");
  await isAtLevel(page, "Everything");
  await opener(page).click();
  await expect(page.getByRole("dialog").getByRole("radio")).toHaveCount(3);
  await isSound(page);
  await page.keyboard.press("Escape");
  await expect(opener(page)).toBeFocused();

  await page.goto("/guest/club_run/ch_run_kit_swap");
  await toList(page);
  await expect(channel(page, "race-day")).toHaveAccessibleName(/4 unread$/);
  await expect(club(page)).toHaveAccessibleName(/unread/);
  await page.getByRole("button", { name: "Mute club" }).click();
  await expect(page.getByRole("button", { name: "Mute club" })).toHaveAttribute("aria-pressed", "true");
  await expect(channel(page, "race-day")).toHaveAccessibleName(/\(muted\)$/);
  expect(await weightOf(page, "race-day")).toBeLessThan(600);
  await expect(channel(page, "routes")).toHaveAccessibleName(/\(muted\) ?, 1 mentions you$/);
  await isSound(page);
  await page.getByRole("button", { name: "Mute club" }).click();
  await expect(channel(page, "race-day")).toHaveAccessibleName(/4 unread$/);
});

test("a phone's header leaves the bell to the channel's details, and marks what is muted", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 740 });
  await page.goto(RUN);
  const title = page.getByRole("heading", { level: 1 });
  await expect(details(page)).toBeVisible();
  await expect(bell(page)).toHaveCount(0);
  await expect(mark(page)).toHaveCount(0);
  await setLevel(page, "Muted");
  await expect(mark(page)).toBeVisible();
  await expect(title).toHaveAccessibleName("thursday-run");
  await isSound(page);

  // The club's own mute counts as well, and the details say so.
  await setLevel(page, "Everything");
  await expect(mark(page)).toHaveCount(0);
  await toList(page);
  await page.getByRole("button", { name: "Mute club" }).click();
  await channel(page, "thursday-run").click();
  await expect(mark(page)).toBeVisible();
  await details(page).click();
  await expect(page.getByRole("dialog")).toContainText("Lockside Runners is muted");
  await expect(page.getByRole("dialog").getByRole("radio", { name: "Everything" })).toBeChecked();
  await page.keyboard.press("Escape");

  // A direct message has no details to put it in.
  await toList(page);
  await page.getByRole("link", { name: /^Fran/ }).click();
  await expect(bell(page)).toBeVisible();
  await expect(details(page)).toHaveCount(0);
});

test("a name too long for a phone ends in an ellipsis, and is still read out in full", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto(RUN);
  await toList(page);
  await page.getByRole("button", { name: "New channel" }).click();
  const name = "early-morning-canal-loop-and-coffee-club";
  await page.getByRole("dialog").getByRole("textbox", { name: "Name" }).fill(name);
  await page.getByRole("dialog").getByRole("button", { name: "Create channel" }).click();
  const title = page.getByRole("heading", { level: 1 });
  await expect(title).toHaveAccessibleName(name);
  await setLevel(page, "Muted");
  const text = title.getByText(name);
  await expect(text).toHaveCSS("text-overflow", "ellipsis");
  expect(await text.evaluate((span) => span.scrollWidth > span.clientWidth)).toBe(true);
  // Nothing beside it is pushed out.
  await expect(mark(page)).toBeInViewport({ ratio: 1 });
  await expect(details(page)).toBeInViewport({ ratio: 1 });
  await isSound(page);
  await details(page).click();
  await expect(page.getByRole("dialog", { name })).toBeVisible();
  expect(await page.getByRole("dialog").evaluate((it) => it.scrollWidth - it.clientWidth)).toBe(0);
});

test("the focus stays in reach when the window crosses the phone's width", async ({ page }) => {
  test.skip(isPhone(page), "a phone's window has one width");
  const [wide, narrow] = [
    { width: 1280, height: 800 },
    { width: 375, height: 740 },
  ];
  await page.setViewportSize(wide);
  await page.goto(RUN);
  await bell(page).focus();
  await page.setViewportSize(narrow);
  await expect(details(page)).toBeFocused();

  // The bell's dialog stays open, and gives the focus to what is there now.
  await page.setViewportSize(wide);
  await bell(page).click();
  await page.setViewportSize(narrow);
  await page.getByRole("dialog").getByRole("radio", { name: "Muted" }).click();
  await page.keyboard.press("Escape");
  await expect(details(page)).toBeFocused();
  await expect(mark(page)).toBeVisible();

  // The other way round, the choices leave the open dialog.
  await details(page).click();
  await page.getByRole("dialog").getByRole("radio", { name: "Muted" }).focus();
  await page.setViewportSize(wide);
  await expect(page.getByRole("dialog").getByRole("button", { name: "Close" })).toBeFocused();
  await expect(page.getByRole("dialog").getByRole("radio")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(details(page)).toBeFocused();
  await expect(bell(page)).toHaveAccessibleName("Notifications: Muted");
  await expect(mark(page)).toHaveCount(0);
});

test("the settings list what differs from the default, and take it back", async ({ page }) => {
  await page.goto(RUN);
  await setLevel(page, "Mentions only");
  await isAtLevel(page, "Mentions only");
  await toList(page);
  await page.getByRole("button", { name: "Mute club" }).click();
  await page.getByRole("link", { name: "Settings" }).click();
  const list = page.getByRole("list", { name: "Not at everything" });
  await expect(list.getByRole("listitem")).toHaveCount(2);
  await expect(list).toContainText("The whole club is muted");
  await expect(list).toContainText("Mentions only · Lockside Runners");
  await isSound(page);
  await page.getByRole("button", { name: "Reset #thursday-run" }).press("Enter");
  await expect(list.getByRole("listitem")).toHaveCount(1);
  await expect(page.getByRole("heading", { name: "Clubs and channels" })).toBeFocused();
  // Its messages still don't count, so nothing may say that they do.
  await expect(
    page.getByText("#thursday-run is at “Everything” again. Lockside Runners is still muted."),
  ).toBeVisible();
  await page.getByRole("button", { name: "Reset Lockside Runners" }).press("Enter");
  await expect(page.getByText("Everything counts, everywhere.")).toBeVisible();
  await page.goBack();
  // Not a new page: that would start over with everything at its default.
  if (isPhone(page)) await channel(page, "thursday-run").click();
  await isAtLevel(page, "Everything");
});

test("quiet hours hide every count and leave names bold, until they end", async ({ page }) => {
  await page.clock.install();
  await page.goto("/guest/settings");
  await setQuiet(page, -1, 1);
  await isSound(page);
  await page.getByRole("link", { name: "Back to your clubs" }).click();
  await toList(page);
  await expect(channel(page, "race-day")).toHaveAccessibleName(/race-day ?, unread$/);
  expect(await weightOf(page, "race-day")).toBeGreaterThanOrEqual(600);
  await expect(club(page)).not.toHaveAccessibleName(/unread|mention/);
  // By itself, with nobody touching anything.
  await page.clock.fastForward("01:01:00");
  await expect(channel(page, "race-day")).toHaveAccessibleName(/\d unread$/);
  await expect(club(page)).toHaveAccessibleName(/unread/);
});

test("quiet hours show no count over a conversation, and still know where they were", async ({ page }) => {
  await page.clock.install();
  await page.goto("/guest/settings");
  await setQuiet(page, -1, 1);
  await page.getByRole("link", { name: "Back to your clubs" }).click();
  await toList(page);
  await channel(page, "thursday-run").click();
  const messages = page.getByRole("list", { name: "Messages", exact: true });
  // Only once it has gone to the latest by itself.
  await expect(messages.getByRole("article").last()).toBeInViewport();
  await messages.getByRole("article").first().focus();
  await page.keyboard.press("Home");
  const jump = page.getByRole("button", { name: "Jump to latest" });
  await expect(jump).toBeVisible();
  // Someone writes meanwhile.
  await page.clock.runFor(30_000);
  await expect(messages).toContainText("Head torch charged. See you at the bridge.");
  await expect(jump).toBeVisible();
  await expect(page.getByRole("button", { name: /new message/ })).toHaveCount(0);
  await page.clock.fastForward("01:01:00");
  await expect(page.getByRole("button", { name: /^\d+ new messages?$/ })).toBeVisible();
});

test("quiet hours say what is wrong with them, and can be turned off", async ({ page }) => {
  await page.goto("/guest/settings");
  await page.getByLabel("From").fill("08:00");
  await page.getByLabel("Until").fill("08:00");
  await page.getByRole("button", { name: "Turn on quiet hours" }).click();
  await expect(page.getByRole("main").getByRole("alert")).toHaveText("Choose an end that differs from the start.");
  await page.getByLabel("Until").fill("09:00");
  await page.getByLabel("Time zone").selectOption("Asia/Tokyo");
  await page.getByRole("button", { name: "Turn on quiet hours" }).click();
  // Times they changed but didn't save go along, and are checked first.
  await page.getByLabel("From").fill("09:00");
  await page.getByRole("button", { name: "Use this device’s time zone" }).click();
  await expect(page.getByRole("main").getByRole("alert")).toHaveText("Choose an end that differs from the start.");
  await page.getByLabel("From").fill("07:30");
  await page.getByRole("button", { name: "Use this device’s time zone" }).press("Enter");
  await expect(page.getByRole("button", { name: "Save quiet hours" })).toBeFocused();
  await expect(page.getByLabel("From")).toHaveValue("07:30");
  await expect(page.getByRole("button", { name: "Use this device’s time zone" })).toHaveCount(0);
  await expect(page.getByLabel("Time zone")).toHaveValue(
    await page.evaluate(() => Intl.DateTimeFormat().resolvedOptions().timeZone),
  );
  // Off again while the offer is there, which goes as well.
  await page.getByLabel("Time zone").selectOption("Asia/Tokyo");
  await page.getByRole("button", { name: "Save quiet hours" }).click();
  await expect(page.getByRole("button", { name: "Use this device’s time zone" })).toBeVisible();
  await page.getByRole("button", { name: "Turn off" }).click();
  await expect(page.getByRole("button", { name: "Turn on quiet hours" })).toBeFocused();
  await expect(page.getByRole("status").filter({ hasText: "Quiet hours are off." })).toBeVisible();
});

test("works with only the keyboard", async ({ page }) => {
  test.skip(isPhone(page), "a phone has none");
  await page.goto(RUN);
  await bell(page).focus();
  await page.keyboard.press("Enter");
  const radio = (name: string) => page.getByRole("dialog").getByRole("radio", { name });
  await expect(radio("Everything")).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(radio("Mentions only")).toBeChecked();
  await page.keyboard.press("ArrowDown");
  await expect(radio("Muted")).toBeChecked();
  await page.keyboard.press("Escape");
  await expect(bell(page)).toBeFocused();
  await expect(bell(page)).toHaveAccessibleName("Notifications: Muted");
  await page.getByRole("button", { name: "Mute club" }).focus();
  await page.keyboard.press("Space");
  await expect(page.getByRole("button", { name: "Mute club" })).toHaveAttribute("aria-pressed", "true");
});

test("a member's settings are kept, and only a clubmate sees until when they are quiet", async ({
  browser,
  baseURL,
  viewport,
}) => {
  test.skip(Boolean(process.env.E2E_BASE_URL), "makes accounts");
  const { ann, ben, clubId, channelId } = await clubOfTwo({ browser, baseURL, viewport });

  await ann.page.goto(`/app/${clubId}/${channelId}`);
  await setLevel(ann.page, "Muted");
  await ann.page.reload();
  await isAtLevel(ann.page, "Muted");
  expect(JSON.stringify(await ben.get("/api/clubs"))).not.toContain('"level"');

  await ann.page.goto("/app/settings");
  const until = await setQuiet(ann.page, -1, 2);
  await isSound(ann.page);
  expect(JSON.stringify(await ben.get("/api/clubs"))).not.toContain("quietHours");
  await ben.page.goto(`/app/${clubId}/${channelId}`);
  if (isPhone(ben.page)) await ben.page.getByRole("button", { name: "Back to channels" }).click();
  await ben.page.getByRole("button", { name: "New message" }).click();
  await ben.page.getByRole("button", { name: "Message Ann Quiet" }).click();
  await expect(ben.page.getByText(`Ann is quiet until ${until}`)).toBeVisible();
  await ben.page.getByRole("textbox", { name: "Message Ann Quiet" }).fill("Awake?");
  await ben.page.keyboard.press("Enter");
  await expect(bell(ben.page)).toBeVisible();
  await expect(ben.page.getByText(`Ann is quiet until ${until}`)).toBeVisible();
  await bell(ben.page).click();
  await expect(ben.page.getByRole("dialog").getByRole("radio")).toHaveCount(2);
  await isSound(ben.page);
  await ben.page.keyboard.press("Escape");

  // Their card says it as well.
  const hello = { clientMsgId: crypto.randomUUID(), body: "Hello from Ann" };
  expect(await ann.send("post", `/api/channels/${channelId}/messages`, hello)).toBe(200);
  await ben.page.goto(`/app/${clubId}/${channelId}`);
  await ben.page
    .getByRole("article")
    .filter({ hasText: "Hello from Ann" })
    .getByRole("button", { name: "Ann Quiet" })
    .first()
    .click();
  await expect(ben.page.getByRole("dialog")).toContainText(`Quiet until ${until}`);
  await isSound(ben.page);
  await ben.page.goBack();

  // And nothing of it once they aren't quiet.
  await setQuiet(ann.page, 1, 2);
  expect(await ben.get(`/api/people/${ann.id}/quiet`)).toEqual({ until: null });
  await ben.page.reload();
  await expect(bell(ben.page)).toBeVisible();
  await expect(ben.page.getByText(/quiet until/)).toHaveCount(0);

  // What the form can't send is refused, and so is anyone else's channel.
  expect(await ben.send("put", "/api/channels/nothing/level", { level: "muted" })).toBe(404);
  expect(await ben.send("put", `/api/channels/${channelId}/level`, { level: "loud" })).toBe(400);
  expect(await ben.send("put", `/api/clubs/${clubId}/mute`, { on: "yes" })).toBe(400);
  expect(await ben.send("put", "/api/profile/quiet-hours", {})).toBe(400);
  await Promise.all([ann, ben].map(({ context }) => context.close()));
});

test("a canceled meet-up gets through a muted club and quiet hours, and a changed one waits", async ({
  browser,
  baseURL,
  viewport,
}) => {
  test.skip(Boolean(process.env.E2E_BASE_URL), "makes accounts");
  const { ann, ben, clubId, channelId } = await clubOfTwo({ browser, baseURL, viewport });
  const details = (days: number) => ({
    ...{ title: "Night swim", place: "The lido", measure: "1 km", timeZone: "UTC" },
    startsLocal: new Date(Date.now() + days * 24 * 3_600_000).toISOString().slice(0, 16),
  });
  expect(await ann.send("post", `/api/channels/${channelId}/meetup`, details(3))).toBe(200);
  const [{ channels }] = (await ann.get("/api/clubs")).clubs;
  const meetup = `/api/meetups/${channels[0].meetup.id}`;
  expect(await ben.send("put", `${meetup}/going`, { on: true })).toBe(200);
  expect(await ben.send("put", `/api/clubs/${clubId}/mute`, { on: true })).toBe(200);
  const switcher = ben.page
    .getByRole("navigation", { name: "Clubs", exact: true })
    .getByRole("link", { name: /^Night Swimmers/ });
  const look = async () => {
    await ben.page.goto("/app/settings");
    await expect(switcher).toBeVisible();
  };

  expect(await ann.send("patch", meetup, details(4))).toBe(200);
  await look();
  await expect(switcher).toHaveAccessibleName(/a meet-up you’re going to has changed/);
  await setQuiet(ben.page, -1, 2);
  await expect(switcher).not.toHaveAccessibleName(/meet-up you/);
  expect(await ann.send("post", `${meetup}/cancel`, { reason: "Storm" })).toBe(200);
  await look();
  await expect(switcher).toHaveAccessibleName(/a meet-up you’re going to is canceled/);
  await isSound(ben.page);
  await Promise.all([ann, ben].map(({ context }) => context.close()));
});

test("a level that couldn't be saved is said, also once the dialog is closed", async ({
  browser,
  baseURL,
  viewport,
}) => {
  test.skip(Boolean(process.env.E2E_BASE_URL), "makes accounts");
  const { ann, ben, clubId, channelId } = await clubOfTwo({ browser, baseURL, viewport });
  const { page } = ann;
  await page.goto(`/app/${clubId}/${channelId}`);
  let fail = () => {};
  const held = new Promise<void>((resolve) => (fail = resolve));
  await page.route("**/api/channels/*/level", async (route) => {
    await held;
    await route.abort();
  });
  await setLevel(page, "Muted");
  await isAtLevel(page, "Muted");
  fail();
  const alert = page.getByRole("main").getByRole("alert").filter({ hasText: "Your choice for #general wasn’t saved." });
  await expect(alert).toBeVisible();
  await isAtLevel(page, "Everything");
  await isSound(page);
  await alert.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await expect(alert).toHaveCount(0);
  await expect(page.getByRole("dialog").getByRole("radio")).toHaveCount(3);
  await page.keyboard.press("Escape");
  await expect(opener(page)).toBeFocused();
  await Promise.all([ann, ben].map(({ context }) => context.close()));
});

test("someone's quiet hours end on an open page without keeping it busy", async ({ browser, baseURL, viewport }) => {
  test.skip(Boolean(process.env.E2E_BASE_URL), "makes accounts");
  const { ann, ben, clubId } = await clubOfTwo({ browser, baseURL, viewport });
  const { page } = ben;
  await page.addInitScript(() => {
    const original = window.setTimeout;
    const counted = Object.assign(window, { timers: 0 });
    // Never within the same millisecond, where a loop would stop by luck.
    window.setTimeout = ((run: () => void, delay = 0, ...rest: unknown[]) => {
      counted.timers++;
      return original(run, Math.max(delay, 2), ...rest);
    }) as typeof original;
  });
  const timers = () => page.evaluate(() => (window as unknown as { timers: number }).timers);
  expect(
    await ann.send("post", `/api/clubs/${clubId}/messages`, {
      personId: ben.id,
      clientMsgId: crypto.randomUUID(),
      body: "Hi",
    }),
  ).toBe(200);
  const [{ directMessages }] = (await ben.get("/api/clubs")).clubs;
  const until = Date.now() + 4_000;
  await page.route("**/api/people/*/quiet", (route) =>
    route.fulfill({ json: { until: new Date(until).toISOString() } }),
  );
  await page.goto(`/app/${clubId}/${directMessages[0].id}`);
  await expect(page.getByText(/^Ann is quiet until/)).toBeVisible();
  await expect(page.getByText(/^Ann is quiet until/)).toHaveCount(0);
  const before = await timers();
  await page.waitForTimeout(1_000);
  expect((await timers()) - before).toBeLessThan(20);
  await Promise.all([ann, ben].map(({ context }) => context.close()));
});
