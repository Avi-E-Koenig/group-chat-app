import AxeBuilder from "@axe-core/playwright";
import { type APIRequestContext, expect, type Page, test } from "@playwright/test";
import { chooseByKeyboard, replyTo } from "./actions";
import { signUp } from "./mailbox";

const COURSE = "https://www.riversidehalf.example/course";

test("a guest sees the sample's card and opens it by keyboard, and their own link stays a link", async ({
  page,
  baseURL,
}) => {
  const elsewhere: string[] = [];
  page.on("request", (request) => {
    const { protocol, hostname } = new URL(request.url());
    if (protocol.startsWith("http") && hostname !== new URL(baseURL!).hostname) elsewhere.push(request.url());
  });
  await page.goto("/guest/club_run/ch_run_race_day");
  const message = page.locator('[data-message="m_0172"]');
  const card = message.getByRole("link", { name: "Course map | Riverside Half Marathon", exact: true });
  await card.scrollIntoViewIfNeeded();
  const image = message.locator("[data-card] img");
  await expect(image).toHaveJSProperty("naturalWidth", 1200);
  await expect(image).toHaveAttribute("alt", "");
  // All of the card is the link.
  await image.evaluate((element) => element.scrollIntoView({ block: "center" }));
  await page.context().route(COURSE, (route) => route.fulfill({ body: "The course" }));
  const [opened] = await Promise.all([page.waitForEvent("popup"), image.click({ force: true })]);
  await expect(opened).toHaveURL(COURSE);
  await opened.close();
  for (const link of [card, message.getByRole("link", { name: COURSE })]) {
    await expect(link).toHaveAttribute("href", COURSE);
    await expect(link).toHaveAttribute("rel", "noopener noreferrer");
    await expect(link).toHaveAttribute("target", "_blank");
  }

  const long = `https://a.example/${"long-".repeat(60)}`;
  await page.getByRole("textbox", { name: /^Message/ }).fill(`(${long}), or https://b.example/x.`);
  await page.keyboard.press("Enter");
  const mine = page.locator("[data-message]").last();
  await expect(mine.getByRole("link")).toHaveText([long, "https://b.example/x"]);
  await expect(mine.locator("[data-card]")).toHaveCount(0);
  const room = page.getByRole("list", { name: "Messages" }).locator("..");
  expect(await room.evaluate((element) => element.scrollWidth - element.clientWidth)).toBe(0);
  expect(elsewhere).toEqual([]);
});

test("links and cards are reached with Tab, from their message", async ({ page, viewport }) => {
  test.skip(viewport!.width < 760, "runs once");
  await page.goto("/guest/club_run/ch_run_race_day");
  const message = page.locator('[data-message="m_0172"]');
  await message.focus();
  // The bar, the link in the text and then the card.
  for (const name of [null, COURSE, "Course map | Riverside Half Marathon"]) {
    await page.keyboard.press("Tab");
    if (name) await expect(message.getByRole("link", { name, exact: true })).toBeFocused();
  }
  expect(await page.locator("[data-message] a[tabindex='0']").count()).toBe(2);
});

test("links work next to mentions, in a thread and around a search result", async ({ page }) => {
  await page.goto("/guest/club_run/ch_run_race_day");
  await page.getByRole("textbox", { name: /^Message/ }).pressSequentially("Hi @fran");
  await page.keyboard.press("Tab");
  await page.keyboard.type("see https://a.example/map, ok?");
  await page.keyboard.press("Enter");
  const mine = page.locator("[data-message]").last();
  await expect(mine).toContainText("Hi @Fran Whitlock see https://a.example/map, ok?");
  await expect(mine.getByRole("link")).toHaveText("https://a.example/map");

  const message = page.locator('[data-message="m_0172"]');
  // It is taller than a phone's list, and gets held near its top.
  await message.evaluate((element) => element.scrollIntoView());
  await replyTo(message);
  const thread = page.getByRole("region", { name: /^Thread/ });
  await expect(thread.locator("[data-card] img")).toHaveJSProperty("naturalWidth", 1200);
  await page.goto("/guest/club_run/ch_run_race_day");

  const search = page.getByRole("dialog", { name: "Jump to" });
  await expect(async () => {
    if (!(await search.isVisible())) await page.keyboard.press("ControlOrMeta+k");
    await expect(search.getByRole("combobox")).toBeFocused({ timeout: 500 });
  }).toPass();
  await page.keyboard.type("course map cheer");
  const result = search.getByRole("option").filter({ hasText: "Course map, if anyone" });
  await expect(result.locator("mark").first()).toHaveText("Course");
  await expect(result.locator("a")).toHaveCount(0);
  await result.click();
  await expect(page).toHaveURL(/message=m_0172/);
  await expect(page.locator("article[aria-current=true] [data-card] img")).toHaveJSProperty("naturalWidth", 1200);
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
});

test.describe("for members", () => {
  test.skip(Boolean(process.env.E2E_BASE_URL), "creates accounts");

  const ask = (request: APIRequestContext, viewer: string, method: string, path: string, data: object = {}) =>
    request.fetch(path, { method, headers: { "x-viewer": viewer }, data });

  /** A new account with a club of its own. Without live events, so cards show after loading again. */
  async function start(page: Page, name: string) {
    await page.route("**/api/ably/token", (route) => route.abort());
    const { id } = await signUp(page.request, name);
    const club = { name: "Race fans", description: "", crest: "run", colorPair: "towpath" };
    const { clubId } = await (await ask(page.request, id, "POST", "/api/clubs", club)).json();
    const headers = { "x-viewer": id };
    const [{ channelId }] = await (await page.request.get("/api/unread", { headers })).json();
    const send = async (body: string) => {
      const data = { clientMsgId: crypto.randomUUID(), body };
      const sent = await ask(page.request, id, "POST", `/api/channels/${channelId}/messages`, data);
      return (await sent.json()).id as string;
    };
    const cardOf = async (messageId: string) => {
      const { rows } = await (await page.request.get(`/api/channels/${channelId}/messages`, { headers })).json();
      return rows.find((row: { id: string }) => row.id === messageId)?.preview;
    };
    return { id, send, cardOf, open: () => page.goto(`/app/${clubId}/${channelId}`) };
  }

  test("a link gets its card, which changes with the link and goes with the message", async ({ page }, { project }) => {
    const { id, send, cardOf, open } = await start(page, `Links ${project.name}`);
    const ids: Record<string, string> = {};
    for (const path of ["race", "club", "plain", "broken", "missing"])
      ids[path] = await send(`Look: https://www.links.example/${path}#here`);
    for (const path of ["race", "club", "plain", "broken"])
      await expect.poll(async () => (await cardOf(ids[path]!))?.title, { timeout: 15_000 }).toBeTruthy();
    expect(await cardOf(ids.missing!)).toBeUndefined();
    expect((await cardOf(ids.race!)).image).toEqual({ width: 1200, height: 630 });

    await open();
    const messageOf = (path: string) => page.locator("[data-message]", { hasText: `links.example/${path}` });
    const race = messageOf("race").locator("[data-card]");
    // On a slow computer the list goes to its newest message only after the first scroll.
    await expect(async () => {
      await race.scrollIntoViewIfNeeded();
      await expect(race.locator("img")).toHaveJSProperty("naturalWidth", 1200, { timeout: 1000 });
    }).toPass({ timeout: 10_000 });
    await expect(race.getByRole("link")).toHaveAttribute("href", "https://www.links.example/race#here");
    // Whatever the page calls itself.
    await expect(race).toContainText("www.links.example");
    await expect(race).toContainText("Riverside Races");
    await messageOf("club").locator("[data-card]").scrollIntoViewIfNeeded();
    await expect(messageOf("club").locator("[data-card] img")).toHaveJSProperty("naturalWidth", 200);
    await expect(messageOf("plain").locator("[data-card]")).toContainText("www.links.example");
    await expect(messageOf("broken").locator("[data-card]")).toBeVisible();
    await expect(messageOf("broken").locator("img[src^=blob]")).toHaveCount(0);
    await expect(messageOf("missing").locator("[data-card]")).toHaveCount(0);

    const { id: card } = await cardOf(ids.race!);
    const links = async (viewer: string, ids: unknown) =>
      ask(page.request, viewer, "POST", "/api/previews/links", { ids });
    expect((await (await links(id, [card, "nothing"])).json()).links).toHaveLength(1);
    expect((await links("someone-else", [card])).status()).toBe(401);
    expect((await links(id, "all")).status()).toBe(400);

    const [{ url: file }] = (await (await links(id, [card])).json()).links;
    expect((await fetch(file)).status).toBe(200);
    const body = "Rather https://www.links.example/club";
    expect(
      await (await ask(page.request, id, "PATCH", `/api/messages/${ids.race}`, { body })).json(),
    ).not.toHaveProperty("preview");
    await expect.poll(async () => (await cardOf(ids.race!))?.title).toBe("Lockside Runners");
    // The old card's file is gone at once, although its link still works for a minute.
    await expect.poll(async () => (await fetch(file)).status).toBe(404);
    await ask(page.request, id, "DELETE", `/api/messages/${ids.race}`);
    expect(await cardOf(ids.race!)).toBeUndefined();
    expect((await (await links(id, [card])).json()).links).toEqual([]);
  });

  test("editing takes the card away at once", async ({ page, viewport }) => {
    test.skip(viewport!.width < 760, "runs once");
    const { send, cardOf, open } = await start(page, "Editor");
    const id = await send("https://www.links.example/plain");
    await expect.poll(() => cardOf(id)).toBeTruthy();
    await open();
    const message = page.locator("[data-message]").last();
    await expect(message.locator("[data-card]")).toBeVisible();
    await chooseByKeyboard(message, "Edit");
    await message.getByRole("textbox").fill("never mind");
    await page.keyboard.press("Enter");
    await expect(message).toContainText("never mind");
    await expect(message.locator("[data-card]")).toHaveCount(0);
  });
});
