import AxeBuilder from "@axe-core/playwright";
import { type APIRequestContext, type Browser, expect, type Page, test } from "@playwright/test";
import { choose, chooseByKeyboard, openMenu, planMeetup, replyTo } from "./actions";
import { signUp } from "./mailbox";

// Against a deployed site, set E2E_PASSWORD to the demo accounts' password.
const password = process.env.E2E_BASE_URL ? process.env.E2E_PASSWORD : process.env.ABLY_API_KEY && "only-for-tests";
test.skip(!password, "needs the demo accounts and Ably");

// One run covers both sizes: Avery is at a desk and Billie on a phone. Two runs at once would share the accounts,
// and signing Billie out in one drops Billie's connection in the other.
test.skip(({ viewport }) => viewport!.width < 760, "runs once");
test.describe.configure({ mode: "serial" });

let avery: Page;
let billie: Page;
const unique = (text: string) => `${text} ${crypto.randomUUID().slice(0, 8)}`;
const messageField = (page: Page) => page.getByRole("textbox", { name: "Message #thursday-run" });
const message = (page: Page, text: string) => page.getByRole("article").filter({ hasText: text });

async function signIn(browser: Browser, name: string, viewport: { width: number; height: number }): Promise<Page> {
  const page = await (await browser.newContext({ viewport })).newPage();
  await page.goto("/sign-in");
  await page.getByLabel("Email").fill(`${name}@usuals.example`);
  await page.getByLabel("Password").fill(password!);
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { level: 1, name: "thursday-run" })).toBeVisible();
  return page;
}

test.beforeAll(async ({ browser }) => {
  [avery, billie] = await Promise.all([
    signIn(browser, "avery", { width: 1280, height: 800 }),
    signIn(browser, "billie", { width: 375, height: 740 }),
  ]);
});
test.afterAll(() => Promise.all([avery, billie].map((page) => page?.context().close())));

test("shows the sample conversation, and who is here", async () => {
  await expect(message(avery, "Route for tonight")).toBeAttached();
  await expect(avery.getByTestId("online")).toContainText("Billie");
  await expect(billie.getByTestId("online")).toContainText("Avery");
});

test("says who is around on every avatar, and doesn't show a reload as leaving", async () => {
  const dialog = (page: Page) => page.getByRole("dialog");
  await avery.getByRole("button", { name: /^\d+ members$/ }).click();
  const row = dialog(avery).getByRole("listitem").filter({ hasText: "Billie Demo" });
  await expect(row).toContainText("Online");
  await expect(dialog(avery).getByRole("listitem").filter({ hasText: "Offline" }).first()).toBeAttached();
  // Noted as it happens, because a check now and then could miss a flash.
  await row.evaluate((element) => {
    const seen: string[] = [];
    Object.assign(window, { seen });
    new MutationObserver(() => seen.push(element.textContent)).observe(element, {
      childList: true,
      subtree: true,
      characterData: true,
    });
  });
  await billie.reload();
  await expect(billie.getByTestId("online")).toContainText("Avery");
  await avery.waitForTimeout(3000);
  await expect(row).toContainText("Online");
  expect(await avery.evaluate(() => (window as unknown as { seen: string[] }).seen)).toEqual([]);
  await avery.keyboard.press("Escape");
});

test("carries typing and a message to the other person without a refresh", async () => {
  const text = unique("See you at the bridge");
  await messageField(avery).pressSequentially(text, { delay: 20 });
  await expect(billie.getByText("Avery is typing…")).toBeVisible();
  await avery.keyboard.press("Enter");
  await expect(message(billie, text)).toBeInViewport();
  await expect(billie.getByText("Avery is typing…")).toBeHidden();
  await expect(message(avery, text)).toHaveCount(1);
  await expect(message(avery, text)).not.toContainText("Sending");
});

test("catches up on what was said while offline", async () => {
  const text = unique("Said while you were away");
  await billie.context().setOffline(true);
  await messageField(avery).fill(text);
  await avery.keyboard.press("Enter");
  await expect(message(avery, text)).not.toContainText("Sending");
  await billie.context().setOffline(false);
  await expect(message(billie, text)).toBeInViewport({ timeout: 15_000 });

  // And the live connection is back, not only the one look at the server.
  await expect(avery.getByTestId("online")).toContainText("Billie", { timeout: 15_000 });
  const next = unique("Welcome back");
  await messageField(avery).fill(next);
  await avery.keyboard.press("Enter");
  await expect(message(billie, next)).toBeInViewport({ timeout: 15_000 });
});

test("keeps a message that couldn't be sent, and sends it once on retry", async () => {
  const text = unique("Stuck in the tunnel");
  await billie.context().setOffline(true);
  await messageField(billie).fill(text);
  await billie.keyboard.press("Enter");
  await expect(message(billie, text)).toContainText("Not sent.");
  await billie.context().setOffline(false);
  await billie.getByRole("button", { name: "Try again" }).click();
  await expect(message(avery, text)).toHaveCount(1, { timeout: 15_000 });
  await expect(message(billie, text)).not.toContainText("Not sent.");
});

test("shows a planned meet-up to the other person, and why it was canceled, without a refresh", async () => {
  const row = (page: Page) => page.getByRole("region", { name: "Next meet-up" });
  const title = unique("Canal loop");
  await expect(avery.getByRole("article").last()).toBeVisible();
  await row(avery)
    .getByRole("button", { name: /^Plan / })
    .click();
  await planMeetup(avery, title);
  await expect(row(billie)).toContainText(title);
  await expect(row(billie)).toContainText("1 going");
  await expect(billie.getByRole("button", { name: "Edit" })).toHaveCount(0);
  await row(billie).getByRole("button", { name: "I’m going" }).click();
  await expect(row(avery)).toContainText("2 going");
  await avery.reload();
  await expect(row(avery)).toContainText("2 going");

  await row(avery).getByRole("button", { name: title }).click();
  await avery.getByRole("dialog").getByRole("button", { name: "Cancel the meet-up" }).click();
  await avery.getByLabel("Reason").fill("The towpath is flooded.");
  await avery.getByRole("dialog").getByRole("button", { name: "Cancel the meet-up" }).click();
  // Billie was going, so it's news until it has been on their screen.
  const [seen] = await Promise.all([
    billie.waitForResponse((response) => response.url().endsWith("/meetup/seen")),
    expect(row(billie)).toContainText("Canceled. The towpath is flooded."),
  ]);
  expect(seen.ok()).toBe(true);
  await expect(row(avery)).toContainText("Canceled. The towpath is flooded.");
});

test("counts messages in other channels, and reading in one browser clears them in the other", async ({ browser }) => {
  const second = await signIn(browser, "avery", { width: 1280, height: 800 });
  const raceDay = (page: Page) => page.getByRole("link", { name: "race-day" });
  await billie.getByRole("button", { name: "Back to channels" }).click();
  await raceDay(billie).click();
  const text = unique("Bibs are in my car");
  await billie.getByRole("textbox", { name: "Message #race-day" }).fill(text);
  await billie.keyboard.press("Enter");
  for (const page of [avery, second]) await expect(raceDay(page)).toHaveAccessibleName(/1 unread/);

  await raceDay(avery).click();
  await expect(message(avery, text)).toBeInViewport();
  await expect(avery.getByText("New messages", { exact: true })).toBeInViewport();
  for (const page of [avery, second]) await expect(raceDay(page)).not.toHaveAccessibleName(/unread/);
  await avery.getByRole("link", { name: "thursday-run" }).click();
  await second.context().close();

  // On a phone, the way back says what is waiting elsewhere.
  const reply = unique("Which car");
  await messageField(avery).fill(reply);
  await avery.keyboard.press("Enter");
  const back = billie.getByRole("button", { name: "Back to channels" });
  await expect(back).toHaveAccessibleName(/unread/);
  await back.click();
  await expect(billie.getByRole("link", { name: "thursday-run" })).toHaveAccessibleName(/1 unread/);
  await billie.getByRole("link", { name: "thursday-run" }).click();
  await expect(message(billie, reply)).toBeInViewport();
});

test("a mention gets its own badge, for the person mentioned", async () => {
  await avery.getByRole("link", { name: "race-day" }).click();
  const field = avery.getByRole("textbox", { name: "Message #race-day" });
  const text = unique("can you bring the bibs");
  await field.pressSequentially("@bil");
  await expect(avery.getByRole("option", { name: "Billie Demo" })).toHaveAttribute("aria-selected", "true");
  await avery.keyboard.press("Enter");
  await expect(field).toHaveValue("@Billie Demo ");
  await avery.keyboard.type(text);
  await avery.keyboard.press("Enter");
  await expect(message(avery, text)).toContainText(`@Billie Demo ${text}`);

  const back = billie.getByRole("button", { name: "Back to channels" });
  await expect(back).toHaveAccessibleName(/unread, 1 mentions you/);
  await back.click();
  const raceDay = billie.getByRole("link", { name: "race-day" });
  await expect(raceDay).toHaveAccessibleName(/1 mentions you/);
  await raceDay.click();
  await expect(message(billie, text)).toContainText("@Billie Demo");
  await back.click();
  await expect(raceDay).not.toHaveAccessibleName(/unread/);
  for (const page of [avery, billie]) await page.getByRole("link", { name: "thursday-run" }).click();
});

test("moves between clubs, each with its own colors and unread mark", async () => {
  test.skip(Boolean(process.env.E2E_BASE_URL), "needs the second club of the test database");
  const club = (page: Page, name: string) =>
    page.getByRole("navigation", { name: "Clubs", exact: true }).getByRole("link", { name });
  const color = () =>
    avery.getByRole("navigation", { name: / channels$/ }).evaluate((nav) => getComputedStyle(nav).backgroundColor);
  const before = await color();

  // By keyboard on a wide screen: the club opens with its first channel beside the list.
  await club(avery, "Second Shift").focus();
  await avery.keyboard.press("Enter");
  await expect(avery.getByRole("heading", { level: 1, name: "late-show" })).toBeVisible();
  await expect(club(avery, "Second Shift")).toHaveAttribute("aria-current", "true");
  expect(await color()).not.toBe(before);

  // Billie is on a phone and in the other club. The switcher is above the channel list.
  await expect(club(billie, "Second Shift")).toBeHidden();
  const text = unique("doors at ten");
  await avery.getByRole("textbox", { name: "Message #late-show" }).fill(text);
  await avery.keyboard.press("Enter");
  await billie.getByRole("button", { name: "Back to channels" }).click();
  await expect(club(billie, "Second Shift")).toHaveAccessibleName("Second Shift, 1 unread");
  expect((await new AxeBuilder({ page: billie }).analyze()).violations).toEqual([]);
  await club(billie, "Second Shift").click();
  await expect(billie.getByRole("link", { name: "projection-booth" })).toHaveCount(0);
  await billie.getByRole("link", { name: "late-show" }).click();
  await expect(message(billie, text)).toBeInViewport();

  // A channel Billie isn't in looks the same as one that doesn't exist.
  await avery.getByRole("link", { name: "projection-booth" }).click();
  await expect(avery.getByRole("heading", { level: 1 })).toContainText("projection-booth");
  const secret = new URL(avery.url()).pathname;
  const other = await billie.context().newPage();
  const seen: string[] = [];
  for (const path of [
    secret,
    `${secret.slice(0, secret.lastIndexOf("/"))}/${crypto.randomUUID()}`,
    `/app/${crypto.randomUUID()}`,
  ]) {
    await other.goto(path);
    await expect(other.getByRole("heading", { level: 1, name: "There’s nothing here for you" })).toBeVisible();
    seen.push(await other.getByRole("main").innerText());
    expect(await other.content()).not.toContain("projection-booth");
  }
  expect(new Set(seen).size).toBe(1);
  await other.close();

  // Back works, and an address opens straight to its channel.
  await avery.goBack();
  await expect(avery.getByRole("heading", { level: 1, name: "late-show" })).toBeVisible();
  await avery.goto(secret);
  await expect(avery.getByRole("heading", { level: 1 })).toContainText("projection-booth");
  for (const page of [avery, billie]) {
    if (page === billie) await page.getByRole("button", { name: "Back to channels" }).click();
    await club(page, "Lockside Runners").click();
    await page.getByRole("link", { name: "thursday-run" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "thursday-run" })).toBeVisible();
  }
});

test("an edited message changes for everyone, and a deleted one leaves its place", async () => {
  const text = unique("the start is at sevn");
  const field = avery.getByRole("textbox", { name: "Message #thursday-run" });
  await field.fill(text);
  await field.press("Enter");
  await expect(message(billie, text)).toBeVisible();

  // By keyboard: from the field back to the message, then to its actions.
  const sent = message(avery, text);
  await chooseByKeyboard(sent, "Edit message");
  const form = avery.getByRole("textbox", { name: "Edit message" });
  await expect(form).toBeFocused();
  await expect(form).toHaveValue(text);
  expect((await new AxeBuilder({ page: avery }).analyze()).violations).toEqual([]);
  await avery.keyboard.press("Escape");
  await expect(sent).toBeFocused();

  await chooseByKeyboard(sent, "Edit message");
  const better = text.replace("sevn", "seven");
  await form.fill(better);
  await avery.keyboard.press("Enter");
  await expect(message(avery, better)).toBeFocused();
  await expect(message(avery, better)).toContainText("(edited)");
  await expect(message(billie, better)).toContainText("(edited)");
  // Only your own can be changed.
  await expect((await openMenu(message(billie, better))).getByRole("menuitem")).toHaveText(["Copy text"]);
  await billie.keyboard.press("Escape");

  await chooseByKeyboard(message(avery, better), "Delete message");
  const dialog = avery.getByRole("dialog", { name: "Delete this message?" });
  await expect(dialog.getByRole("button", { name: "Keep it" })).toBeFocused();
  expect((await new AxeBuilder({ page: avery }).analyze()).violations).toEqual([]);
  await avery.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(message(avery, better)).toBeFocused();
  await chooseByKeyboard(message(avery, better), "Delete message");
  await dialog.getByRole("button", { name: "Delete", exact: true }).click();
  for (const page of [avery, billie]) {
    await expect(message(page, better)).toHaveCount(0);
    await expect(page.getByRole("article").last()).toContainText("Message deleted");
  }
  await expect(avery.getByRole("article").last()).toBeFocused();
});

test("a reaction shows for the other person at once, and both ways", async () => {
  const text = unique("who is bringing cake");
  await messageField(avery).fill(text);
  await avery.keyboard.press("Enter");
  // Billie's window is narrow, so the bar has the picker only.
  const pick = async (emoji: string) => {
    await message(billie, text).hover();
    await message(billie, text).getByRole("button", { name: "Choose an emoji" }).click();
    const picker = billie.getByRole("dialog", { name: "Choose an emoji" });
    await picker.getByRole("textbox", { name: "Search emoji by name" }).fill(emoji);
    await picker.getByRole("button", { name: emoji, exact: true }).click();
  };
  await pick("fire");
  const fire = (page: Page, count: number) =>
    message(page, text).getByRole("button", { name: `${count} fire ${count === 1 ? "reaction" : "reactions"}` });
  await expect(fire(billie, 1)).toHaveAttribute("aria-pressed", "true");
  await expect(fire(avery, 1)).toHaveAttribute("aria-pressed", "false");
  await fire(avery, 1).click();
  for (const page of [avery, billie]) await expect(fire(page, 2)).toHaveAttribute("aria-pressed", "true");
  await choose(message(avery, text), "Who reacted");
  await expect(avery.getByRole("dialog").getByRole("listitem")).toHaveText(["You", "Billie Demo"]);
  await avery.keyboard.press("Escape");
  await fire(billie, 2).click();
  await expect(fire(avery, 1)).toHaveAttribute("aria-pressed", "true");
  await expect(message(avery, text)).not.toContainText("(edited)");

  // Taken back when it doesn't get through, and it says so.
  await billie.route("**/reactions", (route) => route.abort());
  await pick("red heart");
  await expect(message(billie, text).getByRole("alert")).toContainText("didn’t get through");
  await expect(message(billie, text).getByRole("button", { name: /red heart reaction/ })).toHaveCount(0);
  await billie.unroute("**/reactions");
});

test("a reply and typing go to the other person's thread, and reading it clears it everywhere", async ({ browser }) => {
  const thread = (page: Page) => page.getByRole("region", { name: /^Thread/ });
  const field = (page: Page) => thread(page).getByRole("textbox", { name: "Reply in this thread" });
  const [question, answer, thanks] = [unique("Anyone driving"), unique("I have two seats"), unique("One for me")];
  await messageField(avery).fill(question);
  await avery.keyboard.press("Enter");
  // Sent before the thread has loaded, it waits in the field and goes by itself.
  let arrive = () => {};
  const held = new Promise<void>((resolve) => (arrive = resolve));
  await billie.route("**/threads/*", async (route) => {
    await held;
    await route.continue();
  });
  await replyTo(message(billie, question));
  await field(billie).fill(answer);
  await billie.keyboard.press("Enter");
  await expect(field(billie)).toHaveValue(answer);
  arrive();
  await expect(field(billie)).toHaveValue("");
  await billie.unroute("**/threads/*");

  // The channel shows that there is a reply, and Avery is in the thread because it's their message.
  await expect(message(avery, question).getByRole("button", { name: /^1 reply/ })).toBeVisible();
  await expect(message(avery, answer)).toHaveCount(0);
  const second = await signIn(browser, "avery", { width: 1280, height: 800 });
  const waiting = (page: Page) => page.getByText("1 new reply in a thread");
  for (const page of [avery, second]) await expect(waiting(page)).toBeVisible();
  await message(avery, question)
    .getByRole("button", { name: /^1 reply/ })
    .click();
  await expect(thread(avery)).toContainText(answer);
  for (const page of [avery, second]) await expect(waiting(page)).toHaveCount(0);

  await field(avery).pressSequentially(thanks, { delay: 20 });
  await expect(thread(billie).getByText("Avery is typing…")).toBeVisible();
  // In the thread only. The channel is open next to it.
  await expect(second.getByText("Avery is typing…")).toHaveCount(0);
  await avery.keyboard.press("Enter");
  await expect(thread(billie)).toContainText(thanks);
  await expect(thread(billie).getByText("Avery is typing…")).toBeHidden();
  await second.context().close();
  await avery.keyboard.press("Escape");
  await expect(thread(avery)).toHaveCount(0);
  await billie.getByRole("button", { name: "Back to #" }).click();
  await expect(thread(billie)).toHaveCount(0);
});

test("changes missed while offline show up after reconnecting", async () => {
  const text = unique("bring lights");
  const field = billie.getByRole("textbox", { name: "Message #thursday-run" });
  await field.fill(text);
  await field.press("Enter");
  await expect(message(avery, text)).toBeVisible();
  await avery.context().setOffline(true);
  await expect(avery.getByText("You’re offline. New messages will wait.")).toBeVisible();

  await choose(message(billie, text), "Edit message");
  await billie.getByRole("textbox", { name: "Edit message" }).fill(`${text}, please`);
  await billie.getByRole("button", { name: "Save" }).click();
  await expect(message(billie, `${text}, please`)).toContainText("(edited)");

  await avery.context().setOffline(false);
  await expect(message(avery, `${text}, please`)).toContainText("(edited)", { timeout: 15_000 });
  await expect(avery.getByText("You’re offline. New messages will wait.")).toBeHidden();
  await expect(avery.getByText("Reconnecting…")).toBeHidden({ timeout: 15_000 });
});

test("goes on by itself once there are live updates again", async () => {
  test.skip(Boolean(process.env.E2E_BASE_URL), "needs the test server");
  const page = await avery.context().newPage();
  await page.route("**/api/ably/token", (route) => route.fulfill({ status: 409, json: { refusal: "live-full" } }));
  await page.goto(avery.url());
  const paused = page.getByText("Live updates are paused until next month.");
  await expect(paused).toBeVisible();
  await page.unroute("**/api/ably/token");
  // An answer counts for ten minutes.
  await page.clock.setFixedTime(Date.now() + 11 * 60_000);
  await expect(paused).toBeHidden({ timeout: 40_000 });

  const text = unique("Back again");
  await messageField(billie).fill(text);
  await messageField(billie).press("Enter");
  await expect(message(page, text)).toBeVisible();
  await page.close();
});

test("is accessible, and never scrolls sideways", async () => {
  for (const page of [avery, billie]) {
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  }
});

/** Asks the way an open page does: it says who it belongs to. */
const ask = (request: APIRequestContext, path: string, viewer = "") =>
  request.get(path, { headers: { "x-viewer": viewer } });

test("starts a club, and lets someone in with its link", async () => {
  test.skip(Boolean(process.env.E2E_BASE_URL), "leaves a club behind");
  const name = unique("Night Owls");
  // Billie's phone has the start of the app open in a second tab, which should notice by itself.
  const elsewhere = await billie.context().newPage();
  await elsewhere.setViewportSize({ width: 1280, height: 800 });
  await elsewhere.goto("/app");
  const clubs = (page: Page) => page.getByRole("navigation", { name: "Clubs", exact: true });

  await clubs(avery).getByRole("link", { name: "Start or join a club" }).press("Enter");
  await expect(avery.getByRole("heading", { level: 1, name: "Start a club" })).toBeVisible();
  expect((await new AxeBuilder({ page: avery }).analyze()).violations).toEqual([]);
  await avery.getByRole("textbox", { name: "Name" }).fill(name);
  await avery.getByRole("radio", { name: "Music" }).press("Space");
  await avery.getByRole("radio", { name: "Green and yellow" }).press("ArrowLeft");
  await expect(avery.getByRole("radio", { name: "Brown and sky blue" })).toBeChecked();
  await avery.getByRole("button", { name: "Start the club" }).press("Enter");
  await expect(avery.getByRole("heading", { level: 1, name: "general" })).toBeVisible();
  await expect(clubs(avery).getByRole("link", { name })).toBeFocused();

  await avery.getByRole("button", { name: "Invite" }).click();
  const dialog = avery.getByRole("dialog");
  const link = await dialog.getByRole("textbox", { name: "Invite link" }).inputValue();
  expect((await new AxeBuilder({ page: avery }).analyze()).violations).toEqual([]);

  await billie.goto(new URL(link).pathname);
  await expect(billie.getByRole("heading", { level: 1, name })).toBeVisible();
  await expect(billie.getByText("1 member", { exact: true })).toBeVisible();
  expect((await new AxeBuilder({ page: billie }).analyze()).violations).toEqual([]);
  await billie.getByRole("button", { name: "Join the club" }).click();
  await expect(billie.getByRole("heading", { level: 1, name })).toBeVisible();
  await expect(billie.getByRole("button", { name: "Edit club" })).toHaveCount(0);
  await expect(clubs(elsewhere).getByRole("link", { name })).toBeVisible();

  // The new member can talk at once, and the owner's open page learns who that is.
  await dialog.getByRole("button", { name: "Close" }).click();
  await billie.getByRole("link", { name: "general" }).click();
  const text = unique("hello owls");
  await billie.getByRole("textbox", { name: "Message #general" }).fill(text);
  await billie.getByRole("button", { name: "Send" }).click();
  await expect(message(avery, text)).toContainText("Billie Demo");
  await clubs(elsewhere).getByRole("link", { name }).click();
  await expect(message(elsewhere, text)).toBeVisible();
  await elsewhere.close();

  // Resetting the link ends the old one.
  await avery.getByRole("button", { name: "Invite" }).click();
  await dialog.getByRole("button", { name: "Reset link" }).click();
  await expect(dialog.getByRole("status")).toContainText("The old one no longer works");
  expect(await dialog.getByRole("textbox", { name: "Invite link" }).inputValue()).not.toBe(link);
  await avery.keyboard.press("Escape");
  await expect(avery.getByRole("button", { name: "Invite" })).toBeFocused();

  await avery.getByRole("button", { name: "Edit club" }).click();
  await dialog.getByRole("textbox", { name: "Name" }).fill(`${name}!`);
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(avery.getByRole("heading", { level: 2, name: `${name}!` })).toBeVisible();

  const late = await billie.context().newPage();
  await late.goto(new URL(link).pathname);
  await expect(late.getByRole("heading", { level: 1, name: "This invite doesn’t work" })).toBeVisible();
  await late.close();

  for (const page of [avery, billie]) {
    if (page === billie) await page.getByRole("button", { name: "Back to channels" }).click();
    await clubs(page).getByRole("link", { name: "Lockside Runners" }).click();
    await page.getByRole("link", { name: "thursday-run" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "thursday-run" })).toBeVisible();
  }
});

test("keeps a private channel out of sight, and cuts off whoever leaves or is removed", async () => {
  test.skip(Boolean(process.env.E2E_BASE_URL), "leaves channels behind");
  const [open, secret] = [`open-${crypto.randomUUID().slice(0, 6)}`, `secret-${crypto.randomUUID().slice(0, 6)}`];
  const dialog = (page: Page) => page.getByRole("dialog");
  const list = (page: Page) => page.getByRole("navigation", { name: / channels$/ });
  const create = async (name: string, kind: "Public" | "Private") => {
    await avery.getByRole("button", { name: "New channel" }).press("Enter");
    await dialog(avery).getByRole("textbox", { name: "Name" }).fill(name);
    await dialog(avery).getByRole("radio", { name: kind }).check();
    await dialog(avery).getByRole("button", { name: "Create channel" }).press("Enter");
    await expect(avery.getByRole("heading", { level: 1 })).toContainText(name);
  };
  await avery
    .getByRole("navigation", { name: "Clubs", exact: true })
    .getByRole("link", { name: "Second Shift" })
    .click();
  await billie.getByRole("button", { name: "Back to channels" }).click();
  await billie
    .getByRole("navigation", { name: "Clubs", exact: true })
    .getByRole("link", { name: "Second Shift" })
    .click();

  // Billie's open list learns of the public one by itself, and never of the private one.
  await create(secret, "Private");
  const secretPath = new URL(avery.url()).pathname;
  await avery.getByRole("textbox", { name: `Message ${secret}` }).fill("only for me");
  await avery.keyboard.press("Enter");
  await create(open, "Public");
  await billie.getByRole("button", { name: `Join ${open}` }).click();
  await expect(billie.getByRole("heading", { level: 1 })).toContainText(open);

  // A mention of it is a lock without a name, and once it is deleted, it says that.
  await avery.getByRole("textbox", { name: `Message #${open}` }).fill(`see #${secret}`);
  await avery.keyboard.press("Enter");
  await avery.keyboard.press("Enter");
  await expect(avery.getByRole("article").last()).toContainText(secret);
  await expect(billie.getByRole("article").last()).toContainText("private channel");
  expect(await billie.content()).not.toContain(secret);

  // Added to it, Billie can open it at once.
  await avery.goto(secretPath);
  await avery.getByRole("button", { name: /^Channel details/ }).click();
  expect((await new AxeBuilder({ page: avery }).analyze()).violations).toEqual([]);
  await dialog(avery).getByRole("button", { name: "Add people" }).click();
  await dialog(avery).getByRole("button", { name: "Add Billie Demo" }).click();
  await expect(dialog(avery).getByRole("status")).toHaveText("Billie Demo is in.");
  await billie.getByRole("button", { name: /Back to channels/ }).click();
  await list(billie).getByRole("link", { name: secret }).click();
  await expect(message(billie, "only for me")).toBeVisible();
  await avery.keyboard.press("Escape");
  await dialog(avery).getByRole("button", { name: "Close" }).click();
  const live = unique("live in here");
  await avery.getByRole("textbox", { name: `Message ${secret}` }).fill(live);
  await avery.keyboard.press("Enter");
  await expect(message(billie, live)).toBeVisible();
  await expect(avery.getByTestId("online")).toContainText("Billie");

  // Taken out again while it is open.
  await avery.getByRole("button", { name: /^Channel details/ }).click();
  await dialog(avery).getByRole("button", { name: "Remove Billie Demo" }).click();
  await dialog(avery).getByRole("button", { name: "Remove", exact: true }).click();
  await expect(billie.getByRole("heading", { level: 1, name: "There’s nothing here for you" })).toBeVisible();
  expect(await billie.content()).not.toContain(live);
  await expect(dialog(avery).getByRole("button", { name: "Remove Billie Demo" })).toHaveCount(0);

  // The last one out deletes it, after a warning.
  await dialog(avery).getByRole("button", { name: "Leave" }).click();
  await expect(dialog(avery)).toContainText("You’re the last one in here");
  await dialog(avery).getByRole("button", { name: "Leave and delete it" }).click();
  await expect(list(avery).getByRole("link", { name: secret })).toHaveCount(0);
  await expect(dialog(avery)).toHaveCount(0);
  await list(avery).getByRole("link", { name: open }).click();
  await expect(avery.getByRole("article").last()).toContainText("deleted channel");

  // Deleting the public one takes it from both.
  await avery.getByRole("button", { name: /^Channel details/ }).click();
  await dialog(avery).getByRole("button", { name: "Delete" }).click();
  await dialog(avery).getByRole("button", { name: "Delete the channel" }).click();
  await expect(list(avery).getByRole("link", { name: open })).toHaveCount(0);
  for (const page of [avery, billie]) {
    await page.goto("/app");
    await expect(page.getByRole("heading", { level: 1, name: "thursday-run" })).toBeVisible();
  }
});

test("gives roles, removes someone while they watch, and deletes the club", async () => {
  test.skip(Boolean(process.env.E2E_BASE_URL), "announces clubs to everyone in them");
  const name = unique("Early Birds");
  const dialog = (page: Page) => page.getByRole("dialog");
  const clubs = (page: Page) => page.getByRole("navigation", { name: "Clubs", exact: true });
  const invite = async () => {
    await avery.getByRole("button", { name: "Invite" }).click();
    const link = await dialog(avery).getByRole("textbox", { name: "Invite link" }).inputValue();
    await avery.keyboard.press("Escape");
    return new URL(link).pathname;
  };
  const join = async (path: string) => {
    await billie.goto(path);
    await billie.getByRole("button", { name: "Join the club" }).click();
    await billie.getByRole("link", { name: "general" }).click();
    await expect(billie.getByRole("heading", { level: 1, name: "general" })).toBeVisible();
  };
  await clubs(avery).getByRole("link", { name: "Start or join a club" }).click();
  await avery.getByRole("textbox", { name: "Name" }).fill(name);
  await avery.getByRole("button", { name: "Start the club" }).click();
  await expect(avery.getByRole("heading", { level: 1, name: "general" })).toBeVisible();
  const first = await invite();
  await join(first);
  const say = async (page: Page, text: string) => {
    await page.getByRole("textbox", { name: "Message #general" }).fill(text);
    await page.keyboard.press("Enter");
  };

  // Only once Billie is an admin can Billie delete Avery's message, without loading the page again.
  const oops = unique("oops");
  await say(avery, oops);
  await expect((await openMenu(message(billie, oops))).getByRole("menuitem")).toHaveText(["Copy text"]);
  await billie.keyboard.press("Escape");
  await avery.getByRole("button", { name: "2 members", exact: true }).press("Enter");
  expect((await new AxeBuilder({ page: avery }).analyze()).violations).toEqual([]);
  await dialog(avery).getByRole("button", { name: "Manage Billie Demo" }).press("Enter");
  await dialog(avery).getByRole("button", { name: "Make admin" }).press("Enter");
  await expect(dialog(avery).getByRole("status")).toHaveText("Billie Demo is an admin now.");
  await choose(message(billie, oops), "Delete message");
  await dialog(billie).getByRole("button", { name: "Delete", exact: true }).click();
  await expect(dialog(billie)).toHaveCount(0);
  await expect(message(avery, oops)).toHaveCount(0);

  // Removed with the channel open: gone within seconds, as if the club had never been there.
  const clubPath = new URL(billie.url()).pathname;
  const channelId = clubPath.split("/").at(-1)!;
  await dialog(avery).getByRole("button", { name: "Remove from club" }).click();
  await expect(dialog(avery).getByRole("checkbox", { name: /Reset the invite link/ })).toBeChecked();
  expect((await new AxeBuilder({ page: avery }).analyze()).violations).toEqual([]);
  await dialog(avery).getByRole("button", { name: "Remove", exact: true }).click();
  await expect(dialog(avery).getByRole("listitem")).toHaveCount(1);
  await dialog(avery).getByRole("button", { name: "Close" }).click();
  await expect(billie.getByRole("heading", { level: 1, name: "There’s nothing here for you" })).toBeVisible();
  expect(await billie.locator("body").innerText()).not.toContain(name);
  const session = await (await billie.request.get("/api/auth/get-session")).json();
  for (const id of [channelId, crypto.randomUUID()]) {
    expect((await ask(billie.request, `/api/channels/${id}/messages`, session.user.id)).status()).toBe(404);
  }
  await billie.goto(clubPath);
  await expect(billie.getByRole("heading", { level: 1, name: "There’s nothing here for you" })).toBeVisible();
  await billie.goto(first);
  await expect(billie.getByRole("heading", { level: 1, name: "This invite doesn’t work" })).toBeVisible();

  // Back with the new link, and out again by choice. What Billie wrote stays.
  await join(await invite());
  const bye = unique("bye all");
  await say(billie, bye);
  await expect(message(avery, bye)).toContainText("Billie Demo");
  await billie.getByRole("button", { name: /Back to channels/ }).click();
  await billie.getByRole("button", { name: "2 members", exact: true }).click();
  expect((await new AxeBuilder({ page: billie }).analyze()).violations).toEqual([]);
  await dialog(billie).getByRole("button", { name: "Leave club" }).click();
  await dialog(billie).getByRole("button", { name: "Leave club" }).click();
  await expect(clubs(billie).getByRole("link", { name })).toHaveCount(0);
  await expect(dialog(billie)).toHaveCount(0);
  await expect(message(avery, bye)).toContainText("Former member");

  await avery.getByRole("button", { name: "1 member", exact: true }).click();
  await dialog(avery).getByRole("button", { name: "Delete club" }).click();
  await dialog(avery).getByRole("button", { name: "Delete the club" }).click();
  await expect(dialog(avery).getByRole("alert")).toHaveText("Type the club’s name exactly as it is.");
  await dialog(avery).getByRole("textbox").fill(name);
  await dialog(avery).getByRole("button", { name: "Delete the club" }).press("Enter");
  await expect(clubs(avery).getByRole("link", { name })).toHaveCount(0);
  await expect(dialog(avery)).toHaveCount(0);

  for (const page of [avery, billie]) {
    await page.goto("/app");
    await expect(page.getByRole("heading", { level: 1, name: "thursday-run" })).toBeVisible();
  }
});

test("two people write to each other in private", async ({ playwright, baseURL }) => {
  test.skip(Boolean(process.env.E2E_BASE_URL), "makes an account");
  // An address of its own, because sign-ins are limited by address.
  const extraHTTPHeaders = { origin: baseURL!, "x-forwarded-for": "10.9.9.7" };
  const caras = await playwright.request.newContext({ baseURL, extraHTTPHeaders });
  const headers = { "x-viewer": (await signUp(caras, "Cara")).id };
  const cara = {
    get: (path: string) => caras.get(path, { headers }),
    post: (path: string, data: object) => caras.post(path, { headers, data }),
  };
  const name = unique("Quiet");
  await avery.goto("/app/new");
  await avery.getByRole("textbox", { name: "Name" }).fill(name);
  await avery.getByRole("button", { name: "Start the club" }).click();
  await expect(avery.getByRole("heading", { level: 1, name: "general" })).toBeVisible();
  await avery.getByRole("button", { name: "Invite" }).click();
  const link = await avery.getByRole("textbox", { name: "Invite link" }).inputValue();
  await avery.keyboard.press("Escape");
  await billie.goto(new URL(link).pathname);
  await billie.getByRole("button", { name: "Join the club" }).click();
  await expect(billie).toHaveURL(/\/app\//);
  expect((await cara.post("/api/clubs/join", { code: link.split("/").at(-1) })).status()).toBe(200);
  await expect(avery.getByRole("button", { name: "3 members", exact: true })).toBeVisible();

  // By keyboard, and nothing exists until the first message.
  await avery.getByRole("button", { name: "New message" }).press("Enter");
  await avery.getByRole("textbox", { name: "Find someone in the club" }).fill("bil");
  await avery.getByRole("button", { name: "Message Billie Demo" }).press("Enter");
  const field = avery.getByRole("textbox", { name: "Message Billie Demo" });
  await expect(field).toBeFocused();
  expect(await billie.getByRole("link", { name: "Avery Demo" }).count()).toBe(0);
  await avery.route("**/api/clubs/*/messages", (route) => route.abort());
  await avery.keyboard.type("never mind");
  await avery.keyboard.press("Enter");
  await expect(message(avery, "never mind")).toContainText("Not sent");
  await message(avery, "never mind").getByRole("button", { name: "Delete" }).press("Enter");
  await expect(field).toBeFocused();
  await avery.unroute("**/api/clubs/*/messages");
  // The conversation takes this page's place while they are writing the next one.
  let arrive = () => {};
  const held = new Promise<void>((resolve) => (arrive = resolve));
  await avery.route("**/api/clubs/*/messages", async (route) => {
    await held;
    await route.continue();
  });
  const text = unique("Just for you");
  await avery.keyboard.type(text);
  await avery.keyboard.press("Enter");
  await avery.keyboard.type("and ano");
  arrive();
  await expect(avery).toHaveURL(/\/app\/[\da-f-]+\/[\da-f-]+$/);
  await expect(field).toHaveValue("and ano");
  await expect(field).toBeFocused();
  await avery.keyboard.type("ther");
  await avery.keyboard.press("Enter");
  await expect(message(avery, text)).not.toContainText("Sending");
  await expect(avery).toHaveURL(/\/app\/[\da-f-]+\/[\da-f-]+$/);
  await expect(message(avery, "and another")).toHaveCount(1);
  await expect(field).toBeFocused();
  const [, , clubId, channelId] = new URL(avery.url()).pathname.split("/");

  // In Billie's open tab, without a refresh.
  await expect(billie.getByRole("link", { name: /^Avery Demo.*2 unread$/ })).toBeVisible();
  await expect(billie.getByRole("link", { name: `${name}, 2 unread` })).toBeAttached();
  await billie.getByRole("link", { name: "Avery Demo" }).click();
  await expect(message(billie, text)).toBeInViewport();
  // The conversation is new to Ably as well, so the first moments may pass without this.
  const reply = billie.getByRole("textbox", { name: "Message Avery Demo" });
  await expect(async () => {
    await reply.fill("");
    await reply.pressSequentially("back at you", { delay: 20 });
    await expect(avery.getByText("Billie is typing…")).toBeVisible({ timeout: 2000 });
  }).toPass({ timeout: 15_000 });
  await billie.keyboard.press("Enter");
  await expect(message(avery, "back at you")).toBeInViewport();
  // The owner's right to delete ends here.
  await expect((await openMenu(message(avery, "back at you"))).getByRole("menuitem")).toHaveText(["Copy text"]);
  await avery.keyboard.press("Escape");
  for (const page of [avery, billie]) {
    const { violations } = await new AxeBuilder({ page }).analyze();
    expect(violations.map(({ id, nodes }) => `${id}: ${nodes[0]?.html}`)).toEqual([]);
  }

  // Cara is in the club, and there is no trace of it.
  const home = await (await cara.get("/api/clubs")).text();
  expect(home).toContain(clubId);
  expect(home).not.toContain(channelId);
  expect(await (await cara.get("/api/unread")).text()).not.toContain(channelId);
  const hidden = [];
  for (const target of [channelId, crypto.randomUUID()]) {
    const answer = await cara.get(`/api/channels/${target}/messages`);
    hidden.push([answer.status(), await answer.text()]);
  }
  expect(hidden[0]).toEqual(hidden[1]);
  expect(hidden[0]![0]).toBe(404);

  // What Avery is writing survives when Cara is quicker.
  await avery.getByRole("button", { name: "New message" }).press("Enter");
  await avery.getByRole("textbox", { name: "Find someone in the club" }).fill("cara");
  await avery.getByRole("button", { name: /^Message Cara/ }).press("Enter");
  const toCara = avery.getByRole("textbox", { name: /^Message Cara/ });
  await expect(toCara).toBeFocused();
  await avery.keyboard.type("are you com");
  const averyId = (await (await avery.request.get("/api/auth/get-session")).json()).user.id;
  const first = { personId: averyId, clientMsgId: crypto.randomUUID(), body: "I was first" };
  expect((await cara.post(`/api/clubs/${clubId}/messages`, first)).ok()).toBe(true);
  await expect(message(avery, "I was first")).toBeVisible();
  await expect(toCara).toHaveValue("are you com");
  await avery.keyboard.type("ing");
  await avery.keyboard.press("Enter");
  await expect(message(avery, "are you coming")).toBeVisible();
  // Only once, not at the next visit.
  await avery.getByRole("link", { name: "general" }).click();
  await avery.getByRole("link", { name: /^Cara/ }).click();
  await expect(toCara).toHaveValue("");

  // From a message's author, the same conversation.
  await avery.getByRole("link", { name: "general" }).click();
  await avery.getByRole("textbox", { name: "Message #general" }).fill("hello all");
  await avery.keyboard.press("Enter");
  await billie.goto(`/app/${clubId}`);
  await billie.getByRole("link", { name: /^general/ }).click();
  await message(billie, "hello all").getByRole("button", { name: "Avery Demo" }).click();
  await billie.getByRole("dialog").getByRole("button", { name: "Message" }).click();
  await expect(billie).toHaveURL(new RegExp(`${channelId}$`));

  // One leaves, and the other can only read.
  await avery.getByRole("link", { name: "Billie Demo" }).click();
  await expect(field).toBeVisible();
  const billieId = (await (await billie.request.get("/api/auth/get-session")).json()).user.id;
  const gone = await billie.request.fetch(`/api/clubs/${clubId}/members`, {
    method: "DELETE",
    headers: { "x-viewer": billieId },
    data: { personId: billieId, resetLink: false },
  });
  expect(gone.status()).toBe(200);
  await expect(avery.getByText("They’ve left the club")).toBeVisible();
  await expect(avery.getByRole("heading", { level: 1, name: "Former member" })).toBeVisible();
  await expect(message(avery, text)).toBeVisible();
  await expect(field).toHaveCount(0);
  await expect(billie.getByRole("heading", { level: 1, name: /nothing here/ })).toBeVisible();
  await expect(billie.locator("body")).not.toContainText(text);
  await avery.reload();
  await expect(message(avery, text)).toBeVisible();

  await avery.getByRole("button", { name: "2 members", exact: true }).click();
  await avery.getByRole("button", { name: "Delete club" }).click();
  await avery.getByRole("dialog").getByRole("textbox").fill(name);
  await avery.getByRole("button", { name: "Delete the club" }).click();
  await expect(avery.getByRole("link", { name })).toHaveCount(0);
  await avery.goto("/app");
  await billie.goto("/app");
  await caras.dispose();
});

test("gives a stranger nothing, signed in or not", async ({ playwright, baseURL, request }) => {
  const id = await avery.evaluate(() =>
    document.querySelector("nav[aria-label$=channels] a")!.getAttribute("href")!.split("/").pop(),
  );
  const messages = `/api/channels/${id}/messages`;
  for (const path of [messages, "/api/unread", "/api/ably/token", "/api/cron/revocations"]) {
    const response = await ask(request, path);
    expect(response.status(), path).toBe(401);
    expect(await response.text()).not.toContain("body");
  }

  test.skip(Boolean(process.env.E2E_BASE_URL), "the rest creates an account");
  const dan = await playwright.request.newContext({
    baseURL,
    extraHTTPHeaders: { origin: baseURL!, "x-forwarded-for": "10.9.9.9" },
  });
  const { id: danId } = await signUp(dan, "Dan");
  expect((await ask(dan, messages, danId)).status()).toBe(404);
  expect((await ask(dan, `/api/channels/${crypto.randomUUID()}/messages`, danId)).status()).toBe(404);
  expect(await (await ask(dan, "/api/unread", danId)).json()).toEqual([]);
  const read = (seq: unknown, viewer = danId) =>
    dan.post(`/api/channels/${id}/read`, { headers: { "x-viewer": viewer }, data: { seq } });
  // The same answer as for a channel that doesn't exist, and it moves nothing.
  expect((await read(1)).status()).toBe(204);
  expect((await read("1")).status()).toBe(400);
  expect((await read(1, "someone-else")).status()).toBe(401);
  // Writing, to a channel or a message he can't see, and in someone else's name.
  const mine = await avery.getByRole("article").last().getAttribute("data-message");
  const write = async (method: string, path: string, data: object, viewer = danId) =>
    (await dan.fetch(path, { method, headers: { "x-viewer": viewer }, data })).status();
  const text = { clientMsgId: crypto.randomUUID(), body: "let me in" };
  expect(await write("POST", messages, text)).toBe(404);
  expect(await write("POST", messages, { body: "no id" })).toBe(400);
  for (const target of [mine, crypto.randomUUID()]) {
    expect(await write("PUT", `/api/messages/${target}/reactions`, { emoji: "👍", on: true })).toBe(404);
    expect(await write("PUT", `/api/messages/${target}/reactions`, { emoji: "not one", on: true })).toBe(400);
    expect(await write("PATCH", `/api/messages/${target}`, { body: "changed" })).toBe(404);
    expect(await write("DELETE", `/api/messages/${target}`, {})).toBe(404);
    expect(await write("DELETE", `/api/messages/${target}`, {}, "someone-else")).toBe(401);
  }
  // A club he isn't in, or none at all.
  const club = new URL(
    (await avery.getByRole("link", { name: "thursday-run" }).getAttribute("href"))!,
    baseURL,
  ).pathname.split("/")[2];
  const details = { name: "Dan's now", description: "", crest: "run", colorPair: "slate" };
  for (const target of [club, crypto.randomUUID()]) {
    expect(await write("PATCH", `/api/clubs/${target}`, details)).toBe(404);
    expect(await write("POST", `/api/clubs/${target}/invite`, {})).toBe(404);
  }
  expect(await write("POST", "/api/clubs/join", { code: "0".repeat(32) })).toBe(404);
  for (const target of [id, crypto.randomUUID()]) {
    expect(await write("PATCH", `/api/channels/${target}`, { name: "mine", topic: "" })).toBe(404);
    expect(await write("DELETE", `/api/channels/${target}`, {})).toBe(404);
    expect(await write("POST", `/api/channels/${target}/members`, { personId: danId })).toBe(404);
    expect(await write("DELETE", `/api/channels/${target}/members`, { personId: danId })).toBe(404);
  }
  for (const target of [club, crypto.randomUUID()]) {
    expect(await write("DELETE", `/api/clubs/${target}`, {})).toBe(404);
    expect(await write("DELETE", `/api/clubs/${target}/members`, { personId: danId, resetLink: true })).toBe(404);
    expect(await write("PATCH", `/api/clubs/${target}/members`, { personId: danId, role: "admin" })).toBe(404);
  }
  expect(await write("POST", `/api/clubs/${club}/channels`, { name: "mine", topic: "", isPrivate: true })).toBe(404);
  expect(await write("POST", "/api/clubs", { ...details, crest: "skull" })).toBe(400);
  expect(await (await ask(dan, "/api/clubs", danId)).json()).toMatchObject({ clubs: [] });
  // The test server gives live access to nobody outside TEST_USERS, because Ably would count them.
  expect((await ask(dan, "/api/ably/token", danId)).status()).toBe(500);
  // A page opened by someone else, whose browser Dan has since signed in with.
  expect((await ask(dan, "/api/ably/token", "someone-else")).status()).toBe(401);
  await dan.dispose();
});

test("cuts the page off when the session ends", async () => {
  // Signing out in another tab of the same browser.
  const other = await billie.context().newPage();
  await other.goto("/app");
  await other.getByRole("button", { name: "Back to channels" }).click();
  await other.getByRole("button", { name: "Sign out" }).click();
  await expect(other).toHaveURL("/sign-in");
  await expect(billie).toHaveURL("/sign-in", { timeout: 15_000 });
  await expect(avery.getByTestId("online")).not.toContainText("Billie", { timeout: 40_000 });

  // An invite opened now still leads there, after signing in.
  await avery.getByRole("button", { name: "Invite" }).click();
  const link = await avery.getByRole("textbox", { name: "Invite link" }).inputValue();
  // An address of its own, because the whole run together is near the sign-in limit.
  await billie.setExtraHTTPHeaders({ "x-forwarded-for": "10.9.9.8" });
  await billie.goto(new URL(link).pathname);
  await billie.getByLabel("Email").fill("billie@usuals.example");
  await billie.getByLabel("Password").fill(password!);
  await billie.keyboard.press("Enter");
  await expect(billie.getByText("You’re already in this club.")).toBeVisible();
});
