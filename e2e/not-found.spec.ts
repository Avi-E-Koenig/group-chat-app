import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";

const SECRET = "Fran wrote: the key is under the mat";

/** Makes the browser fail at something the page needs, as a bug in the page would, for as long as `isBroken` is set. */
const breakPage = (page: Page) =>
  page.addInitScript((message) => {
    Object.assign(window, { isBroken: true });
    const matchMedia = window.matchMedia.bind(window);
    window.matchMedia = (query) => {
      if ("isBroken" in window && window.isBroken && query === "(min-width: 80rem)") throw new Error(message);
      return matchMedia(query);
    };
  }, SECRET);

/** A deployed script has its deployment after a "?". */
const isScript = ({ pathname }: URL) => pathname.startsWith("/_next/static/") && pathname.endsWith(".js");

/** Nothing in the error page itself can fail, so this puts something in it that does. */
const breakErrorPage = (page: Page) =>
  page.route(isScript, async (route) => {
    const response = await route.fetch();
    const code = (await response.text()).replace(
      /"This page couldn[^"]*"/,
      (text) => `(()=>{if(window.isBroken)throw new Error(${JSON.stringify(SECRET)});return ${text}})()`,
    );
    await route.fulfill({ response, body: code });
  });

const repair = (page: Page) => page.evaluate(() => Object.assign(window, { isBroken: false }));

const expectNoSidewaysScroll = async (page: Page) =>
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);

test("an unknown address is a 404 that leads on to the start and the guest club", async ({ page }) => {
  for (const path of ["/nothing-here", "/privacy/nothing/here"]) {
    expect((await page.goto(path))!.status()).toBe(404);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("There’s nothing at this address");
  }
  await expect(page).toHaveTitle("Nothing here · Usuals");
  await expect(page.getByRole("link", { name: "Go to the start" })).toHaveAttribute("href", "/");
  await expectNoSidewaysScroll(page);
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await page.getByRole("link", { name: "Try as guest" }).click();
  await expect(page).toHaveURL("/guest");
});

test("a page that fails says so without saying why, and can be tried again", async ({ page }) => {
  await breakPage(page);
  await page.goto("/guest");
  const heading = page.getByRole("heading", { level: 1, name: "Something went wrong" });
  await expect(heading).toBeFocused();
  await expect(page).toHaveTitle("Something went wrong · Usuals");
  expect(await page.content()).not.toContain(SECRET);
  await expectNoSidewaysScroll(page);
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);

  await repair(page);
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "thursday-run" })).toBeVisible();
});

test("when the error page fails too, a plain one takes over", async ({ page }) => {
  await breakPage(page);
  await breakErrorPage(page);
  await page.goto("/guest");
  // Only this one says "Usuals".
  await expect(page.getByText("Usuals couldn’t be shown just now.")).toBeVisible();
  await expect(page).toHaveTitle("Something went wrong · Usuals");
  expect(await page.content()).not.toContain(SECRET);
  await expectNoSidewaysScroll(page);
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);

  await repair(page);
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "thursday-run" })).toBeVisible();
  // The guest pages may still be loading others ahead.
  await page.unrouteAll({ behavior: "ignoreErrors" });
});

test.describe("for other sites and search engines", () => {
  test.skip(({ viewport }) => viewport!.width < 760, "runs once");

  /** Other sites follow these addresses, so on a deployed site they must be its own. A local build has another port. */
  const expectOwn = (address: string | URL) => {
    const site = process.env.E2E_BASE_URL;
    if (site) expect(new URL(address).origin).toBe(new URL(site).origin);
  };
  const metaOf = (html: string, name: string) =>
    html.match(new RegExp(`<meta (?:name|property)="${name}" content="([^"]*)"`))?.[1];

  test("shared pages come with a title and a picture of the right size", async ({ request }) => {
    const titles: Record<string, string> = {
      "/": "Usuals: where your club talks between meet-ups",
      "/guest": "Look around · Usuals",
      "/privacy": "Privacy · Usuals",
    };
    for (const [path, title] of Object.entries(titles)) {
      const html = await (await request.get(path)).text();
      expect(metaOf(html, "og:title")).toBe(title);
      expect(metaOf(html, "og:site_name")).toBe("Usuals");
      expect(metaOf(html, "twitter:card")).toBe("summary_large_image");
      expect(metaOf(html, "robots")).toBeUndefined();
      const address = new URL(metaOf(html, "og:image")!);
      expectOwn(address);
      const image = await request.get(address.pathname + address.search, { maxRedirects: 0 });
      expect(image.status()).toBe(200);
      expect(image.headers()["content-type"]).toBe("image/png");
      // A PNG starts with its size.
      const png = await image.body();
      expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([1200, 630]);
    }
  });

  test("robots.txt keeps the clubs out, and the sitemap lists the public pages", async ({ request }) => {
    const robots = await request.get("/robots.txt", { maxRedirects: 0 });
    expect(robots.status()).toBe(200);
    const lines = (await robots.text()).split("\n");
    expect(lines.filter((line) => line.startsWith("Disallow"))).toEqual(["Disallow: /app", "Disallow: /api"]);
    expect(lines.find((line) => line.startsWith("Sitemap"))).toMatch(/^Sitemap: https?:\/\/[^/]+\/sitemap\.xml$/);
    expectOwn(lines.find((line) => line.startsWith("Sitemap"))!.slice("Sitemap: ".length));

    const sitemap = await request.get("/sitemap.xml", { maxRedirects: 0 });
    expect(sitemap.status()).toBe(200);
    const pages = [...(await sitemap.text()).matchAll(/<loc>(.*?)<\/loc>/g)].map(([, url]) => new URL(url!));
    pages.forEach(expectOwn);
    expect(pages.map(({ pathname }) => pathname)).toEqual(["/", "/guest", "/privacy"]);
  });

  test("an invite is never indexed, nor the sign-in page it leads to, and says nothing about the club", async ({
    page,
    request,
  }) => {
    const path = `/join/${"0".repeat(32)}`;
    const html = await (await request.get(path, { maxRedirects: 0 })).text();
    expect(metaOf(html, "robots")).toBe("noindex");
    expect(metaOf(html, "og:title")).toBe("Join a club · Usuals");
    await page.goto(path);
    await expect(page).toHaveURL(/\/sign-in\?next=/);
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", "noindex");
  });
});
