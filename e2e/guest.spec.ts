import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Response } from "@playwright/test";
import { choose } from "./actions";

// The stage's demo: someone comes online, types, and their message lands, without signing in.
test("shows the club coming alive", async ({ page }) => {
  await page.goto("/guest");
  await expect(page.getByRole("heading", { level: 1, name: "thursday-run" })).toBeVisible();
  await expect(page.getByRole("complementary", { name: "Guest mode" })).toContainText("Nothing you do is saved");
  await expect(page.getByTestId("online")).not.toContainText("Nell");
  await expect(page.getByTestId("online")).toContainText("Nell", { timeout: 8000 });
  // Only this club's people: Kofi is online, but in another club.
  await expect(page.getByTestId("online")).not.toContainText("Kofi");
  await expect(page.getByText("Gareth is typing…")).toBeVisible({ timeout: 4000 });
  const message = page.getByRole("article").filter({ hasText: "Head torch charged" });
  await expect(message).toBeInViewport({ timeout: 8000 });
  await expect(page.getByText("Gareth is typing…")).toBeHidden();
  await expect(page.locator("[aria-live=polite]")).toHaveText(/Head torch charged/);
});

test("says who is online, away and offline", async ({ page }) => {
  await page.goto("/guest");
  await page.getByRole("button", { name: /^Channel details/ }).click();
  const rows = page.getByRole("dialog").getByRole("listitem");
  for (const word of ["Online", "Away", "Offline"]) await expect(rows.filter({ hasText: word }).first()).toBeAttached();
  await expect(rows.filter({ hasText: "Away" }).first().locator("[data-presence=away]")).toBeAttached();
  await expect(rows.filter({ hasText: "Offline" }).first().locator("[data-presence]")).toHaveCount(0);
});

test("sends with Enter, adds a line with Shift+Enter, and saves nothing", async ({ page }) => {
  const calls: string[] = [];
  page.on("request", (request) => request.method() !== "GET" && calls.push(request.url()));
  await page.goto("/guest");
  const field = page.getByRole("textbox", { name: "Message #thursday-run" });
  await field.pressSequentially("Two");
  await page.keyboard.press("Shift+Enter");
  await page.keyboard.type("lines");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("article").last()).toContainText("Two\nlines");
  await expect(field).toBeFocused();
  await expect(field).toHaveValue("");
  await page.reload();
  await expect(page.getByRole("article").first()).toBeAttached();
  await expect(page.getByText("Two\nlines")).toHaveCount(0);
  expect(calls.filter((url) => new URL(url).origin === new URL(page.url()).origin)).toEqual([]);
});

test("shows all four clubs, each at its own address", async ({ page }) => {
  await page.goto("/guest");
  const isPhone = page.viewportSize()!.width < 760;
  if (isPhone) await page.getByRole("button", { name: "Back to channels" }).click();
  const clubs = page.getByRole("navigation", { name: "Clubs", exact: true }).getByRole("link");
  // With Activity above them, and a last tile to start another.
  await expect(clubs).toHaveCount(6);
  const colors = new Set<string>();
  for (const name of ["The Couch Co-op", "The Late Returns", "Back Row"]) {
    await clubs.filter({ hasText: name }).click();
    const channels = page.getByRole("navigation", { name: `${name} channels` });
    await expect(channels).toBeVisible();
    colors.add(await channels.evaluate((nav) => getComputedStyle(nav).backgroundColor));
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  }
  expect(colors.size).toBe(3);
  await page.getByRole("link", { name: "friday-film" }).click();
  await page.reload();
  await expect(page.getByRole("heading", { level: 1, name: "friday-film" })).toBeVisible();
});

test("edits and deletes your own message, with its mentions kept", async ({ page }) => {
  await page.goto("/guest");
  await expect(page.getByText("(edited)").first()).toBeAttached();
  const field = page.getByRole("textbox", { name: "Message #thursday-run" });
  await field.pressSequentially("@fran");
  await page.keyboard.press("Tab");
  await page.keyboard.type("are you in?");
  await page.keyboard.press("Enter");
  const mine = page.getByRole("article").filter({ hasText: "are you in?" });
  await choose(mine, "Edit message");
  const form = page.getByRole("textbox", { name: "Edit message" });
  await expect(page.getByRole("button", { name: "Save" })).toBeInViewport({ ratio: 1 });
  await expect(form).toHaveValue("@Fran Whitlock are you in?");
  await form.press("End");
  await page.keyboard.type(" Bring @nel");
  // Escape closes the suggestions first, and keeps the form.
  await page.keyboard.press("Escape");
  await expect(form).toBeVisible();
  await page.getByRole("button", { name: "Save" }).click();
  await expect(mine).toContainText("@Fran Whitlock are you in? Bring @nel (edited)");
  await expect(mine.getByText("@Fran Whitlock", { exact: true })).toBeVisible();
  await choose(mine, "Delete message");
  await page.getByRole("dialog").getByRole("button", { name: "Delete", exact: true }).click();
  await expect(mine).toHaveCount(0);
  await expect(page.getByRole("article").filter({ hasText: "Message deleted" })).toBeVisible();
});

test("suggests people and channels, by keyboard and by mouse", async ({ page }) => {
  await page.goto("/guest");
  const field = page.getByRole("textbox", { name: "Message #thursday-run" });
  const options = page.getByRole("option");
  await field.pressSequentially("Ask @");
  await expect(page.getByRole("listbox", { name: "People" })).toBeInViewport({ ratio: 1 });
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await page.keyboard.press("ArrowDown");
  await expect(options.nth(1)).toHaveAttribute("aria-selected", "true");
  await expect(field).toHaveAttribute("aria-activedescendant", (await options.nth(1).getAttribute("id"))!);
  await page.keyboard.type("fran");
  await expect(options).toHaveCount(1);
  await page.keyboard.press("Tab");
  await expect(field).toHaveValue("Ask @Fran Whitlock ");
  await expect(field).toBeFocused();

  await page.keyboard.type("in #rou");
  await options.filter({ hasText: "routes" }).click();
  await expect(field).toHaveValue("Ask @Fran Whitlock in #routes ");
  await page.keyboard.type("or @");
  await page.keyboard.press("Escape");
  await expect(options).toHaveCount(0);
  await page.keyboard.press("Enter");
  await expect(page.getByRole("article").last()).toContainText("Ask @Fran Whitlock in #routes or @");
});

test("marks a channel where someone mentioned the guest", async ({ page, viewport }) => {
  await page.goto("/guest");
  if (viewport!.width < 760) await page.getByRole("button", { name: "Back to channels" }).click();
  await expect(page.getByRole("link", { name: "routes" })).toHaveAccessibleName(/1 unread, 1 mentions you/);
  await expect(page.getByRole("link", { name: "race-day" })).toHaveAccessibleName(/4 unread$/);
});

test("Escape goes from a message to the field, and Shift+Tab back to that message", async ({ page }) => {
  await page.goto("/guest");
  const messages = page.getByRole("article");
  await expect(messages.last()).toBeVisible();
  const field = page.getByRole("textbox", { name: "Message #thursday-run" });
  await field.fill("Half a thought");
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Home");
  const first = page.locator("[data-message]:focus");
  const chosen = page.locator(`[data-message="${await first.getAttribute("data-message")}"]`);
  await page.keyboard.press("Escape");
  await expect(field).toBeFocused();
  await expect(field).toHaveValue("Half a thought");
  // This far up, the way back down is a stop of its own.
  await page.keyboard.press("Shift+Tab");
  await expect(page.getByRole("button", { name: /Jump to latest|new messages?$/ })).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(chosen).toBeFocused();
});

test("moves through messages with the arrow keys, as one Tab stop", async ({ page }) => {
  await page.goto("/guest");
  const messages = page.getByRole("article");
  await expect(messages.last()).toBeVisible();
  await page.getByRole("textbox").focus();
  await page.keyboard.press("Shift+Tab");
  await expect(messages.last()).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await expect(messages.nth(-2)).toBeFocused();
  // By its key, because the script adds messages meanwhile.
  const chosen = page.locator(`[data-message="${await messages.nth(-2).getAttribute("data-message")}"]`);
  // Its author, and Escape gives the focus back.
  await page.keyboard.press("Enter");
  await expect(page.getByRole("dialog").getByRole("button", { name: "Close" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(chosen).toBeFocused();
  // Its actions are one stop more, then its reactions, and then it's on to the composer.
  await page.keyboard.press("Tab");
  await expect(chosen.getByRole("toolbar").getByRole("button").first()).toBeFocused();
  // Its photo comes first.
  await page.keyboard.press("Tab");
  await expect(chosen.locator("[data-photo]")).toBeFocused();
  for (const pill of await chosen.getByRole("list", { name: "Reactions" }).getByRole("button").all()) {
    await page.keyboard.press("Tab");
    await expect(pill).toBeFocused();
  }
  // The photo is tall enough to have scrolled the newest message away.
  await page.keyboard.press("Tab");
  await expect(page.getByRole("button", { name: "Jump to latest" })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(page.getByRole("textbox")).toBeFocused();
});

test("switches channels, and Back returns", async ({ page, viewport }) => {
  await page.goto("/guest");
  if (viewport!.width < 760) await page.getByRole("button", { name: "Back to channels" }).click();
  await page.getByRole("link", { name: "race-day" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "race-day" })).toBeVisible();
  await page.goBack();
  await expect(page.getByRole("link", { name: "thursday-run" })).toHaveCount(1);
  await expect(page.getByRole("heading", { level: 1, name: "race-day" })).toBeHidden();
});

test("is accessible and never scrolls sideways", async ({ page }) => {
  await page.goto("/guest");
  await expect(page.getByRole("article").last()).toBeVisible();
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
});

test("gives nothing of the private channel away in any response", async ({ page }) => {
  const responses = new Map<string, Promise<string>>();
  const collect = (response: Response) => {
    if (!/image|font/.test(response.headers()["content-type"] ?? "")) responses.set(response.url(), response.text());
  };
  page.on("response", collect);
  await page.goto("/guest");
  await expect(page.getByRole("article").last()).toBeVisible();
  // One that starts later could still be on its way when the test ends.
  page.off("response", collect);
  const urls = [...responses.keys()].map((url) => new URL(url).pathname);
  expect(urls).toEqual(expect.arrayContaining(["/guest", "/api/guest", expect.stringMatching(/\.js$/)]));
  for (const [url, text] of responses) {
    const leaked = /Booking and money|Christmas screening|agent_pacer/.exec(await text);
    expect(leaked, url).toBeNull();
  }
});

test("starts a club of your own as a guest", async ({ page }) => {
  await page.goto("/guest/new");
  await page.getByRole("textbox", { name: "Name" }).fill("   ");
  await page.getByRole("button", { name: "Start the club" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "Give the club a name." })).toBeVisible();
  await page.getByRole("textbox", { name: "Name" }).fill("Sunday Bakers");
  await page.getByTitle("Food").click();
  await expect(page.getByRole("radio", { name: "Food" })).toBeChecked();
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  await page.getByRole("button", { name: "Start the club" }).click();
  await expect(page.getByRole("navigation", { name: "Sunday Bakers channels" })).toContainText("1 member");
  await page.getByRole("button", { name: "Invite" }).click();
  await expect(page.getByRole("dialog")).toContainText("your own copy of the demo");
  await page.keyboard.press("Escape");
  await page.getByRole("link", { name: "general" }).click();
  await page.getByRole("textbox", { name: "Message #general" }).fill("Who has flour?");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("article").filter({ hasText: "Who has flour?" })).toBeVisible();
});

test("leaves a channel, joins it again and makes one as a guest", async ({ page }) => {
  await page.goto("/guest/club_run/ch_run_race_day");
  await page.getByRole("button", { name: /^Channel details/ }).click();
  const dialog = page.getByRole("dialog");
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await expect(dialog.getByRole("listitem").filter({ hasText: "Owner" })).toHaveCount(1);
  await dialog.getByRole("button", { name: "Leave" }).click();
  await expect(dialog).toContainText("You can join again whenever you like.");
  await dialog.getByRole("button", { name: "Leave" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  const isPhone = page.viewportSize()!.width < 760;
  await page.getByRole("button", { name: "Join race-day" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "race-day" })).toBeVisible();
  if (isPhone) await page.getByRole("button", { name: /Back to channels/ }).click();

  await page.getByRole("button", { name: "New channel" }).click();
  await dialog.getByRole("textbox", { name: "Name" }).fill("Race day");
  await dialog.getByRole("button", { name: "Create channel" }).click();
  await expect(dialog.getByRole("alert")).toContainText("already has a public channel with that name");
  await dialog.getByRole("textbox", { name: "Name" }).fill("Plan B");
  await dialog.getByRole("radio", { name: "Private" }).check();
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  await dialog.getByRole("button", { name: "Create channel" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toContainText("plan-b");
});

test("leaves a club as a guest", async ({ page }) => {
  // On a phone this is the club's list of channels.
  await page.goto("/guest/club_film");
  await page.getByRole("button", { name: "9 members", exact: true }).click();
  const dialog = page.getByRole("dialog");
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  await expect(dialog.getByRole("button", { name: /^Manage/ })).toHaveCount(0);
  await dialog.getByRole("button", { name: "Leave club" }).click();
  await dialog.getByRole("button", { name: "Leave club" }).click();
  const clubs = page.getByRole("navigation", { name: "Clubs", exact: true });
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(clubs.getByRole("link", { name: "Back Row" })).toHaveCount(0);
  await expect(clubs.getByRole("link", { name: "Lockside Runners" })).toHaveAttribute("aria-current", "true");
});

test("reads and starts direct messages as a guest", async ({ page }) => {
  await page.goto("/guest/club_run");
  await page.getByRole("link", { name: /^Fran/ }).click();
  await expect(page.getByRole("heading", { level: 1, name: /Fran/ })).toBeVisible();
  await expect(page.getByRole("article").first()).toBeAttached();
  await page.goto("/guest/club_run");
  await page.getByRole("button", { name: "New message" }).click();
  await page.getByRole("textbox", { name: "Find someone in the club" }).fill("gareth");
  await page.getByRole("button", { name: /^Message Gareth/ }).click();
  await page.getByRole("textbox", { name: /^Message Gareth/ }).fill("Coming tonight?");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("article").last()).toContainText("Coming tonight?");
  await expect(page).toHaveURL(/\/guest\/club_run\/[\da-f-]{36}$/);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test("every color pair is readable", async ({ page }) => {
  await page.goto("/guest/new");
  await expect(page.getByRole("radio", { name: "Green and yellow" })).toBeAttached();
  const failures = await page.evaluate((pairs) => {
    const context = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
    const luminance = (color: string) => {
      context.fillStyle = color;
      context.fillRect(0, 0, 1, 1);
      const [r, g, b] = [...context.getImageData(0, 0, 1, 1).data].map((value) => {
        const part = value / 255;
        return part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
    };
    const found: string[] = [];
    const radios = [...document.querySelectorAll<HTMLInputElement>("input[name=colors]")].map(({ value }) => value);
    for (const pair of radios) {
      const probe = document.body.appendChild(document.createElement("div"));
      probe.dataset.club = pair;
      const read = (token: string) => {
        probe.style.color = `var(--${token})`;
        return luminance(getComputedStyle(probe).color);
      };
      for (const [front, back, least] of pairs) {
        const [light, dark] = [read(front), read(back)].toSorted((a, b) => b - a);
        const ratio = (light! + 0.05) / (dark! + 0.05);
        if (ratio < least) found.push(`${pair}: ${front} on ${back} is ${ratio.toFixed(2)}`);
      }
      probe.remove();
    }
    return radios.length < 6 ? ["too few pairs"] : found;
  }, READABLE);
  expect(failures).toEqual([]);
});

/** Text needs 4.5, and lines and icons 3. */
const READABLE: [string, string, number][] = [
  ["on-club", "club", 4.5],
  ["on-club", "club-active", 4.5],
  ["on-club-muted", "club", 4.5],
  ["accent", "club", 3],
  ["on-accent", "accent", 4.5],
  ["ink", "ground", 4.5],
  ["ink-2", "ground", 4.5],
  ["ink-2", "card", 4.5],
  ["club-ink", "ground", 4.5],
  ["rule-control", "ground", 3],
];

test("opens someone's card from their avatar, which is part of their name's button", async ({ page }) => {
  await page.goto("/guest");
  const message = page
    .getByRole("article")
    .filter({ has: page.getByRole("button", { name: "Gareth" }) })
    .last();
  const avatar = message.locator("img[src^='/avatars/']").first();
  await avatar.scrollIntoViewIfNeeded();
  const { x, y, width, height } = (await avatar.boundingBox())!;
  // Every corner of it, just inside.
  for (const [across, down] of [
    [2, 2],
    [width - 2, 2],
    [2, height - 2],
    [width - 2, height - 2],
  ] as const) {
    const pressed = await page.evaluate(
      ([left, top]) => document.elementFromPoint(left!, top!)?.closest("button")?.textContent,
      [x + across, y + down],
    );
    expect(pressed).toBe("Gareth Pryce");
  }
  await page.mouse.click(x + width / 2, y + height / 2);
  await expect(page.getByRole("dialog")).toContainText("Gareth");
});
