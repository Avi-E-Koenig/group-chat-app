import { expect, type Locator, type Page, test } from "@playwright/test";

type Script = Record<string, unknown>[];

/** Opens the guest club with only these events, and notes which messages are drawn from then on. */
async function open(page: Page, script: Script = []) {
  await page.route("**/api/guest", async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...(await response.json()), script } });
  });
  // Every message writes its time, so asking for that means it is being drawn. React has no way to tell in production.
  await page.addInitScript(() => {
    const drawn = new Set<string>();
    const write = Date.prototype.toLocaleTimeString;
    Date.prototype.toLocaleTimeString = function (...args) {
      drawn.add(this.toISOString());
      return write.apply(this, args as Parameters<typeof write>);
    };
    Object.assign(window, { drawn });
  });
  await page.goto("/guest");
  await expect(page.getByRole("article").last()).toBeVisible();
  // The names of the rarer emoji load later, and draw the messages that have them once more.
  await expect(page.getByRole("button", { name: /\p{Extended_Pictographic}.* reactions?$/u })).toHaveCount(0);
  // All of them so far. The rest of the test would mean nothing if this found none.
  await expect.poll(() => drawnIn(page)).toHaveLength(await page.getByRole("article").count());
}

const reset = (page: Page) => page.evaluate(() => (window as unknown as { drawn: Set<string> }).drawn.clear());

/** The keys of the messages that were drawn, in the order they stand in. */
const drawnIn = (page: Page) =>
  page.evaluate(() => {
    const { drawn } = window as unknown as { drawn: Set<string> };
    return [...document.querySelectorAll<HTMLElement>("[data-message]")]
      .filter((row) => drawn.has(row.querySelector("time")!.dateTime))
      .map((row) => row.dataset.message!);
  });

const keysOf = (rows: Locator) => rows.evaluateAll((all) => all.map((row) => (row as HTMLElement).dataset.message!));

async function send(page: Page, text: string) {
  await page.getByRole("textbox", { name: "Message #thursday-run" }).fill(text);
  await page.keyboard.press("Enter");
  await expect(page.getByRole("article").last()).toContainText(text);
  await expect(page.getByRole("article").last()).not.toContainText("Sending…");
}

test("a new message leaves the others alone", async ({ page }) => {
  await open(page);
  await send(page, "First");
  await reset(page);
  await send(page, "Second");
  // The one before it is no longer the list's Tab stop.
  expect(await drawnIn(page)).toEqual((await keysOf(page.getByRole("article"))).slice(-2));
  // The two follow each other closely, so the second goes without a name.
  await expect(page.getByRole("article").last().getByRole("heading")).toHaveClass("sr-only");
});

test("what others do draws only the messages it is about", async ({ page }) => {
  const channelId = "ch_run_thursday_run";
  await open(page, [
    { at: 3, type: "rsvp", meetupId: "mu_run_thursday_run", userId: "u_nell", going: true },
    { at: 4, type: "reaction", messageId: "m_0036", emoji: "🔥", userId: "u_nell" },
    { at: 5, type: "message", message: { id: "new", channelId, authorId: "u_nell", body: "Yes!", parentId: "m_0036" } },
    { at: 6, type: "presence", userId: "u_nell", presence: "online" },
  ]);
  const asked = page.locator('[data-message="m_0036"]');
  const byNell = page.getByRole("article").filter({ has: page.getByRole("button", { name: /^Nell/ }) });
  await reset(page);
  await expect(asked.getByRole("button", { name: /1 .*reaction/ })).toBeVisible({ timeout: 8000 });
  await expect(asked.getByRole("button", { name: /1 reply/ })).toBeVisible();
  await expect(page.getByTestId("online")).toContainText("Nell");
  const nells = await keysOf(byNell.filter({ has: page.locator("[data-presence=online]") }));
  expect(nells.length).toBeGreaterThan(0);
  expect((await drawnIn(page)).toSorted()).toEqual([...new Set([...nells, "m_0036"])].toSorted());
});

test("Today becomes Yesterday after midnight", async ({ page }) => {
  await page.clock.setFixedTime(new Date(2026, 10, 5, 23, 50));
  await open(page);
  await send(page, "Before midnight");
  await expect(page.getByText(/^Today · Thu 5 Nov/)).toHaveCount(1);
  await page.clock.setFixedTime(new Date(2026, 10, 6, 0, 10));
  await send(page, "After midnight");
  await expect(page.getByText(/^Yesterday · Thu 5 Nov/)).toHaveCount(1);
  await expect(page.getByText(/^Today · Fri 6 Nov/)).toHaveCount(1);
});

test("shows other times after a move to another time zone", async ({ page }) => {
  await open(page);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Emulation.setTimezoneOverride", { timezoneId: "Asia/Tokyo" });
  await send(page, "Landed");
  const timeIn = (iso: string, timeZone: string) =>
    new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone });
  const before = page.getByRole("article").nth(-2).locator("time").first();
  await expect(before).toHaveText(timeIn((await before.getAttribute("datetime"))!, "Asia/Tokyo"));
});

test("leaves for another page without an error", async ({ page }) => {
  const errors: Error[] = [];
  page.on("pageerror", (error) => errors.push(error));
  // The list goes away and is measured once more, which failed most of the times.
  for (let time = 0; time < 4; time++) {
    await page.goto("/guest");
    await expect(page.getByRole("article").last()).toBeVisible();
    await page.getByRole("complementary", { name: "Guest mode" }).getByRole("link", { name: "Sign up" }).click();
    await expect(page).toHaveURL(/\/sign-up$/);
    await expect(page.getByRole("article")).toHaveCount(0);
  }
  expect(errors).toEqual([]);
});
