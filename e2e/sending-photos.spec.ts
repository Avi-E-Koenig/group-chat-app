import { readFile } from "node:fs/promises";
import AxeBuilder from "@axe-core/playwright";
import { type Browser, expect, type Locator, type Page, test } from "@playwright/test";
import { readImageFile } from "../lib/domain/image-file";
import { app1, exif, GPS, png } from "../lib/domain/image-testing";
import { choose, replyTo } from "./actions";
import { signUp } from "./mailbox";
import { stayOffline } from "./offline";

const RUNNERS = "public/photos/photo-1739368732843-800f36a9b7d0.jpg";
const BOOK = "public/photos/photo-1476275466078-4007374efbbe.jpg";

/** Six by four pixels: a red picture, then a blue one. */
const TWO_FRAMES =
  "R0lGODlhBgAEAIAAAMgeHh4eyCH/C05FVFNDQVBFMi4wAwEAAAAh+QQEMgAAACwAAAAABgAEAAACDgQIECBAgAABAgQIECBQACH5BAQyAAAALAAAAAAGAAQAAAIOTJgwYcKECRMmTJgwYVIAOw==";

const isPhone = (page: Page) => page.viewportSize()!.width < 760;
const axe = async (page: Page) => expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
const field = (page: Page) => page.getByRole("textbox", { name: /^Message / });
const chosen = (page: Page) => page.getByRole("list", { name: "Photos in this message" }).getByRole("listitem");
const last = (page: Page) => page.getByRole("article").last();
const photosOf = (message: Locator) => message.locator("[data-photo] img");
const viewer = (page: Page) => page.getByRole("dialog", { name: /^Photos?$/ });

async function pick(page: Page, files: Parameters<Locator["setInputFiles"]>[0]) {
  await page.locator("input[type=file]").first().setInputFiles(files);
}
/** Until all of them have a preview. */
const areReady = (page: Page, count: number) =>
  expect(page.getByRole("list", { name: "Photos in this message" }).getByRole("img")).toHaveCount(count);

/** What someone drew, as a file. */
async function draw(page: Page, width: number, height: number, { type = "image/png", isClear = false } = {}) {
  const url = await page.evaluate(
    ({ width, height, type, isClear }) => {
      const canvas = Object.assign(document.createElement("canvas"), { width, height });
      const context = canvas.getContext("2d")!;
      if (!isClear) context.fillRect(0, 0, width, height);
      context.fillStyle = "red";
      context.fillRect(width / 4, height / 4, width / 2, height / 2);
      return canvas.toDataURL(type);
    },
    { width, height, type, isClear },
  );
  return { name: "drawing.png", mimeType: type, buffer: Buffer.from(url.split(",")[1]!, "base64") };
}

test.describe("as a guest", () => {
  const isGuests = (url: string) => !url.startsWith("data:");
  let elsewhere: string[] = [];
  test.beforeEach(async ({ page, baseURL }) => {
    elsewhere = [];
    page.on("request", (request) => {
      const url = request.url().replace(/^blob:/, "");
      if (isGuests(url) && (!url.startsWith(baseURL!) || request.method() !== "GET")) elsewhere.push(url);
    });
    await page.goto("/guest");
    await expect(last(page)).toBeInViewport();
  });

  test("adds photos, describes them and looks at them with the keyboard, and nothing leaves the browser", async ({
    page,
  }) => {
    await pick(page, [RUNNERS, BOOK, RUNNERS]);
    await areReady(page, 3);
    await axe(page);
    await page.getByRole("button", { name: "Remove photo 3" }).focus();
    await page.keyboard.press("Enter");
    await expect(chosen(page)).toHaveCount(2);
    await expect(page.getByRole("button", { name: "Remove photo 2" })).toBeFocused();
    await page.getByRole("textbox", { name: "Description of photo 2" }).fill("A book in the grass");
    await page.keyboard.press("Enter");
    await expect(field(page)).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(chosen(page)).toHaveCount(0);

    const message = last(page);
    await expect(photosOf(message)).toHaveCount(2);
    await expect(message.getByRole("img", { name: "Photo from you in #thursday-run" })).toBeInViewport();
    await expect(message).not.toContainText("Sending");
    const width = await page.evaluate(() => document.documentElement.scrollWidth);
    expect(width).toBe(page.viewportSize()!.width);

    await message.focus();
    const first = message.locator("[data-photo='0']");
    for (let i = 0; i < 4 && !(await first.evaluate((button) => button === document.activeElement)); i++) {
      await page.keyboard.press("Tab");
    }
    await expect(first).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(viewer(page).getByRole("img")).toHaveAccessibleName("Photo from you in #thursday-run");
    await expect(viewer(page).getByRole("button", { name: "Close" })).toBeFocused();
    await axe(page);
    await page.keyboard.press("ArrowRight");
    await expect(viewer(page).getByRole("img")).toHaveAccessibleName("A book in the grass");
    await expect(viewer(page).getByRole("status").last()).toHaveText("Photo 2 of 2: A book in the grass");
    await page.keyboard.press("Escape");
    await expect(viewer(page)).toHaveCount(0);
    await expect(message.locator("[data-photo='1']")).toBeFocused();
    expect(elsewhere).toEqual([]);
  });

  test("shows the sample photos from the app itself, in the space kept for them", async ({ page }) => {
    const message = page.getByRole("article").filter({ hasText: "From the summer, when we still had the light" });
    await message.scrollIntoViewIfNeeded();
    const photo = message.getByRole("img", { name: "A group of runners on a riverside path at sunset" });
    await expect(photo).toBeVisible();
    const { width, height } = (await message.locator("[data-photo]").boundingBox())!;
    expect(width / height).toBeCloseTo(1.5, 1);
    expect(width).toBeLessThanOrEqual(isPhone(page) ? 375 : 340);
    await photo.click();
    await expect(viewer(page).getByRole("img")).toBeVisible();
    await expect(viewer(page)).toContainText("Dele");
    await viewer(page).getByRole("button", { name: "Close" }).click();
    expect(elsewhere).toEqual([]);
  });

  test("takes pasted and dropped photos, and leaves a copied text alone", async ({ page }) => {
    test.skip(isPhone(page), "with a mouse and a keyboard");
    const bytes = [...(await readFile(RUNNERS))];
    const transfer = (text?: string) =>
      page.evaluateHandle(
        ({ bytes, text }) => {
          const data = new DataTransfer();
          data.items.add(new File([new Uint8Array(bytes)], "image.jpg", { type: "image/jpeg" }));
          if (text) data.setData("text/plain", text);
          return data;
        },
        { bytes, text },
      );
    const paste = async (text?: string) => {
      const clipboardData = await transfer(text);
      await field(page).evaluate(
        (element, clipboardData) =>
          element.dispatchEvent(new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true })),
        clipboardData,
      );
    };
    await paste("a cell from a table");
    await expect(chosen(page)).toHaveCount(0);
    await paste();
    await areReady(page, 1);

    const dataTransfer = await transfer();
    await last(page).dispatchEvent("dragover", { dataTransfer });
    await expect(page.getByText("Drop your photos to add them")).toBeVisible();
    await last(page).dispatchEvent("drop", { dataTransfer });
    await areReady(page, 2);
    await expect(page.getByText("Drop your photos to add them")).toHaveCount(0);
    // Beside the conversation nothing happens. The browser would open the file instead of the page.
    await page.getByRole("navigation").first().dispatchEvent("drop", { dataTransfer });
    await expect(chosen(page)).toHaveCount(2);
    await expect(page).toHaveURL(/guest/);
  });

  test("says what it can't take", async ({ page }) => {
    const alert = page.getByRole("alert").filter({ hasText: /./ });
    await pick(page, { name: "notes.txt", mimeType: "image/png", buffer: Buffer.from("not a photo") });
    await expect(alert).toHaveText("notes.txt isn’t a photo that works here. Choose a JPEG, PNG, WebP or GIF.");
    await expect(chosen(page)).toHaveCount(0);
    const large = Buffer.concat([await readFile(RUNNERS), Buffer.alloc(10 * 1024 * 1024)]);
    await pick(page, { name: "large.jpg", mimeType: "image/jpeg", buffer: large });
    await expect(alert).toHaveText("large.jpg is larger than 10 MB.");
    // A few bytes that would take more than a gigabyte once opened.
    await pick(page, { name: "huge.png", mimeType: "image/png", buffer: Buffer.from(png(20_000, 20_000)) });
    await expect(alert).toHaveText("huge.png is larger than 50 megapixels.");
    await pick(page, [RUNNERS, RUNNERS, RUNNERS, RUNNERS, RUNNERS]);
    await expect(alert).toHaveText("A message can have up to 4 photos.");
    await areReady(page, 4);
  });

  test("sends once a photo is ready, but not when they have changed the photos since", async ({ page }) => {
    // Photos stay in preparation until this is let go.
    const hold = () =>
      page.evaluate(() => {
        const decode = HTMLImageElement.prototype.decode;
        const held = new Promise<void>((resolve) => Object.assign(window, { letGo: resolve }));
        HTMLImageElement.prototype.decode = async function () {
          await held;
          HTMLImageElement.prototype.decode = decode;
          return decode.call(this);
        };
      });
    const letGo = () => page.evaluate(() => (window as unknown as { letGo: () => void }).letGo());
    const send = () => page.getByRole("button", { name: "Send" }).click();
    const description = page.getByRole("textbox", { name: "Description of photo 1" });

    await hold();
    await pick(page, RUNNERS);
    await send();
    await expect(chosen(page)).toHaveCount(1);
    await letGo();
    await expect(chosen(page)).toHaveCount(0);
    await expect(photosOf(last(page))).toHaveCount(1);

    const sent = page.getByRole("article").locator("[data-photo]");
    const before = await sent.count();
    const changes = [
      () => pick(page, BOOK),
      () => page.getByRole("button", { name: "Remove photo 2" }).click(),
      () => description.fill("Runners"),
    ];
    for (const [index, change] of changes.entries()) {
      await pick(page, RUNNERS);
      await areReady(page, 1);
      await hold();
      await pick(page, index === 1 ? [BOOK, RUNNERS] : BOOK);
      await send();
      await change();
      await letGo();
      await areReady(page, index === 0 ? 3 : 2);
      // Time for a message that shouldn't come.
      await page.waitForTimeout(200);
      for (let left = await chosen(page).count(); left > 0; left--) {
        await page.getByRole("button", { name: "Remove photo 1" }).click();
      }
      expect(await sent.count()).toBe(before);
    }
  });

  test("a photo that fails while it is open is described, and the focus goes back to its message", async ({ page }) => {
    let fail = () => {};
    const held = new Promise<void>((resolve) => (fail = resolve));
    await page.route("**/photos/*.jpg", async (route) => {
      await held;
      await route.abort();
    });
    await page.reload();
    const message = page.getByRole("article").filter({ hasText: "From the summer, when we still had the light" });
    await message.scrollIntoViewIfNeeded();
    await message.locator("[data-photo]").click();
    await expect(viewer(page).getByRole("status").first()).toHaveText("Loading the photo…");
    fail();
    await expect(viewer(page).getByRole("status").first()).toHaveText("The photo didn’t load.", { timeout: 15_000 });
    await expect(viewer(page).getByRole("img")).toHaveCount(0);
    const words = viewer(page).getByText("A group of runners on a riverside path at sunset", { exact: true });
    await expect(words).toBeVisible();
    await expect(words).toHaveAttribute("aria-hidden", "false");
    await axe(page);
    await expect(message.locator("[data-photo]")).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(message).toBeFocused();
  });

  test("keeps the shape of a drawing without a background, and puts it on white", async ({ page }) => {
    await pick(page, await draw(page, 400, 200, { isClear: true }));
    await areReady(page, 1);
    await page.getByRole("button", { name: "Send" }).click();
    const corner = await photosOf(last(page)).evaluate(async (image: HTMLImageElement) => {
      await image.decode();
      const context = new OffscreenCanvas(400, 200).getContext("2d")!;
      context.drawImage(image, 0, 0);
      return { size: [image.naturalWidth, image.naturalHeight], color: [...context.getImageData(2, 2, 1, 1).data] };
    });
    expect(corner).toEqual({ size: [400, 200], color: [255, 255, 255, 255] });
  });

  test("a GIF stands still in the conversation and plays at full size", async ({ page }) => {
    await pick(page, { name: "wave.gif", mimeType: "image/gif", buffer: Buffer.from(TWO_FRAMES, "base64") });
    await areReady(page, 1);
    await page.getByRole("button", { name: "Send" }).click();
    const typeOf = (image: Locator) =>
      image.evaluate(async (element: HTMLImageElement) => (await (await fetch(element.src)).blob()).type);
    await expect(last(page).locator("[data-photo]")).toContainText("GIF");
    expect(await typeOf(photosOf(last(page)))).toBe("image/jpeg");
    await photosOf(last(page)).click();
    expect(await typeOf(viewer(page).getByRole("img"))).toBe("image/gif");
  });

  test("a message that is only a photo can be edited, answered and deleted", async ({ page }) => {
    await pick(page, RUNNERS);
    await areReady(page, 1);
    await page.getByRole("button", { name: "Send" }).click();
    const key = await last(page).getAttribute("data-message");
    const message = page.locator(`[data-message="${key}"]`).first();
    await expect(photosOf(message)).toHaveCount(1);
    await choose(message, "Edit message");
    await message.getByRole("textbox", { name: "Edit message" }).fill("Last week");
    await page.keyboard.press("Enter");
    await expect(message).toContainText("Last week (edited)");

    await replyTo(message);
    const thread = page.getByRole("region", { name: "Thread: replies to Last week (photo)" });
    await expect(thread.locator("[data-photo] img")).toHaveCount(1);
    await thread.locator("input[type=file]").setInputFiles(BOOK);
    await expect(thread.getByRole("textbox", { name: "Description of photo 1" })).toBeVisible();
    // It would close the thread, and the photo would be gone.
    await thread.getByRole("textbox", { name: "Reply in this thread" }).press("Escape");
    await thread.getByRole("button", { name: "Send" }).click();
    await expect(thread.locator("[data-photo] img")).toHaveCount(2);
    await thread.getByRole("button", { name: isPhone(page) ? /^Back to/ : "Close thread" }).click();
    await expect(message).toContainText("1 reply");

    await choose(message, "Delete message");
    await expect(page.getByRole("dialog")).toContainText("with its photos");
    await page.getByRole("dialog").getByRole("button", { name: "Delete" }).click();
    await expect(message).toContainText("Message deleted");
    await expect(photosOf(message)).toHaveCount(0);
  });
});

test.describe("as a member", () => {
  test.skip(Boolean(process.env.E2E_BASE_URL), "creates accounts");
  test.skip(({ viewport }) => viewport!.width < 760, "the server's part is the same");

  async function join(browser: Browser, name: string, viewport = { width: 1280, height: 800 }) {
    const context = await browser.newContext({
      viewport,
      extraHTTPHeaders: { "x-forwarded-for": `10.9.${Math.floor(Math.random() * 254)}.${name.length}` },
    });
    await stayOffline(context);
    const { id } = await signUp(context.request, name);
    const club = { name: "Photo walk", description: "", crest: "photo", colorPair: "petrol" };
    await context.request.post("/api/clubs", { headers: { "x-viewer": id }, data: club });
    const page = await context.newPage();
    await page.goto("/app");
    await expect(field(page)).toBeVisible();
    return page;
  }
  const uploads = "**/incoming/**";

  test("uploads with progress, and another window downloads it once", async ({ browser }) => {
    const page = await join(browser, "Pia");
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    const sent: Buffer[] = [];
    await page.route(uploads, async (route) => {
      sent.push(route.request().postDataBuffer()!);
      await held;
      await route.continue();
    });
    // Taken with a phone that knows where it was.
    const plain = await readFile(RUNNERS);
    const buffer = Buffer.concat([plain.subarray(0, 2), app1("Exif\0\0", exif(GPS)), plain.subarray(2)]);
    expect(readImageFile(buffer)).toMatchObject({ tellsPlace: true });
    await pick(page, [{ name: "phone.jpg", mimeType: "image/jpeg", buffer }, await draw(page, 3000, 1500)]);
    await areReady(page, 2);
    await field(page).fill("From the walk");
    await page.keyboard.press("Enter");
    // In the list at once, and the field is free again.
    await expect(photosOf(last(page))).toHaveCount(2);
    await expect(last(page).getByRole("progressbar", { name: "Uploading photos" })).toBeVisible();
    await expect(field(page)).toHaveValue("");
    await axe(page);
    await expect.poll(() => sent.length).toBe(4);
    release();
    await expect(last(page).getByRole("progressbar")).toHaveCount(0);
    await expect(last(page)).not.toContainText("Not sent");
    const read = sent.map((bytes) => readImageFile(bytes)!);
    expect(read.every(({ tellsPlace, type }) => !tellsPlace && type === "image/jpeg")).toBe(true);
    expect(read.map(({ width }) => width).toSorted((a, b) => a - b)).toEqual([800, 800, 1200, 2048]);

    const other = await page.context().newPage();
    const downloads: string[] = [];
    let isFirst = true;
    await other.route("**/c/**", (route) => {
      downloads.push(route.request().url());
      // As after a minute. The page asks for another link.
      if (isFirst) {
        isFirst = false;
        return route.fulfill({ status: 403 });
      }
      return route.continue();
    });
    await other.goto("/app");
    await expect(photosOf(last(other))).toHaveCount(2);
    expect(downloads).toHaveLength(3);
    await photosOf(last(other)).first().click();
    await expect(viewer(other).getByText("Loading the photo…")).toHaveCount(0);
    const width = () =>
      viewer(other)
        .getByRole("img")
        .evaluate((image: HTMLImageElement) => image.naturalWidth);
    expect(await width()).toBe(1200);
    await other.keyboard.press("ArrowRight");
    await expect.poll(width).toBe(2048);
    await other.keyboard.press("ArrowLeft");
    await expect.poll(width).toBe(1200);
    await other.keyboard.press("Escape");
    expect(downloads).toHaveLength(5);

    // Among its neighbors, from the search.
    await other.keyboard.press("Control+k");
    await other.keyboard.type("walk");
    await other.getByRole("option").filter({ hasText: "From the walk" }).click();
    await expect(other).toHaveURL(/message=/);
    await expect(photosOf(last(other))).toHaveCount(2);
    expect(downloads).toHaveLength(5);
    await page.context().close();
  });

  test("a failed upload can be tried again or thrown away, and says why it was refused", async ({ browser }) => {
    const page = await join(browser, "Quinn");
    let tries = 0;
    await page.route(uploads, (route) => (++tries <= 2 ? route.abort() : route.continue()));
    await pick(page, RUNNERS);
    await areReady(page, 1);
    await page.getByRole("button", { name: "Send" }).click();
    await expect(last(page)).toContainText("Not sent.");
    await expect(photosOf(last(page))).toHaveCount(1);
    await last(page).getByRole("button", { name: "Try again" }).click();
    await expect(last(page)).not.toContainText("Not sent.");
    await expect(last(page).getByRole("progressbar")).toHaveCount(0);
    await page.reload();
    await expect(photosOf(last(page))).toHaveCount(1);

    const count = await page.getByRole("article").count();
    await page.route("**/api/channels/*/photos", (route) =>
      route.fulfill({ status: 409, json: { refusal: "photos-today" } }),
    );
    await pick(page, BOOK);
    await areReady(page, 1);
    await field(page).fill("One more");
    await page.keyboard.press("Enter");
    await expect(last(page)).toContainText("Not sent. You’ve added 40 photos or 40 MB today");
    await axe(page);
    await last(page).getByRole("button", { name: "Delete" }).click();
    await expect(page.getByRole("article")).toHaveCount(count);
    await page.context().close();
  });

  test("lets go of a photo that is far away, and takes it up again on the way back", async ({ browser }) => {
    const page = await join(browser, "Sasha");
    await pick(page, RUNNERS);
    await areReady(page, 1);
    await page.getByRole("button", { name: "Send" }).click();
    await expect(last(page).getByRole("progressbar")).toHaveCount(0);
    await field(page).fill(Array.from({ length: 150 }, (_, line) => `Line ${line}`).join("\n"));
    await page.keyboard.press("Enter");
    await expect(last(page)).toContainText("Line 149");
    await expect(last(page)).not.toContainText("Sending");
    let asked = 0;
    await page.route("**/api/photos/links", (route) => {
      asked++;
      return route.fulfill({ json: { links: [] } });
    });
    await page.reload();
    await expect(last(page)).toBeInViewport();
    const scrollTo = (top: number) =>
      page.locator("[data-scroller]").evaluate((list, top) => list.scrollTo({ top }), top);
    for (const times of [1, 2]) {
      await scrollTo(0);
      await expect.poll(() => asked).toBe(times);
      await expect(page.getByText("A photo didn’t load.")).toBeInViewport();
      await scrollTo(100_000);
      await page.waitForTimeout(300);
    }
    expect(asked).toBe(2);
    await page.context().close();
  });

  test("a photo over the traffic limit shows its description, and the words for why", async ({ browser }) => {
    const page = await join(browser, "Rowan");
    await pick(page, RUNNERS);
    await areReady(page, 1);
    await page.getByRole("textbox", { name: "Description of photo 1" }).fill("Runners by the river");
    await page.getByRole("button", { name: "Send" }).click();
    await expect(last(page).getByRole("progressbar")).toHaveCount(0);
    let asked = 0;
    let refusal = "photos-paused";
    await page.route("**/api/photos/links", (route) => {
      asked++;
      return route.fulfill({ status: 409, json: { refusal } });
    });
    await page.reload();
    await expect(last(page)).toContainText("Runners by the river");
    await expect(last(page)).toContainText("Photos are paused until next month.");
    await axe(page);
    await field(page).fill("The chat goes on");
    await page.keyboard.press("Enter");
    await expect(last(page)).toContainText("The chat goes on");
    refusal = "photos-seen-today";
    await page.reload();
    await expect(page.getByText("You’ve opened as many photos as anyone can in a day.")).toBeVisible();
    expect(asked).toBe(2);
    await page.context().close();
  });
});
