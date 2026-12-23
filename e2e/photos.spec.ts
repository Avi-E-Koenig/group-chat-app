import { type APIRequestContext, expect, type Page, test } from "@playwright/test";
import { signUp } from "./mailbox";

// The requests behind sending a photo, from a real browser to a real storage. The page itself is in sending-photos.spec.ts.
test.skip(Boolean(process.env.E2E_BASE_URL), "creates accounts");
test.skip(({ viewport }) => viewport!.width < 760, "runs once");

const ask = (request: APIRequestContext, viewer: string, path: string, data: object = {}) =>
  request.post(path, { headers: { "x-viewer": viewer }, data });

/** Draws a photo in both sizes, uploads it and answers with what confirming it said. */
const addPhoto = (page: Page, viewer: string, channel: string, type: string) =>
  page.evaluate(
    async ({ viewer, channel, type }) => {
      const draw = (width: number, height: number) => {
        const canvas = Object.assign(document.createElement("canvas"), { width, height });
        const context = canvas.getContext("2d")!;
        for (let x = 0; x < width; x += 16) {
          context.fillStyle = `hsl(${x} 70% 50%)`;
          context.fillRect(x, 0, 16, height);
        }
        return new Promise<Blob>((resolve) => canvas.toBlob((blob) => resolve(blob!), type));
      };
      const post = async (path: string, body: object) =>
        (
          await fetch(path, {
            method: "POST",
            headers: { "x-viewer": viewer, "content-type": "application/json" },
            body: JSON.stringify(body),
          })
        ).json();
      const [full, preview] = [await draw(2048, 1365), await draw(800, 533)];
      const size = ({ type, size: bytes }: Blob) => ({ type, bytes });
      const to = await post(`/api/channels/${channel}/photos`, { full: size(full), preview: size(preview) });
      const put = (url: string, file: Blob) => fetch(url, { method: "PUT", body: file }).then(({ status }) => status);
      const statuses = await Promise.all([put(to.full, full), put(to.preview, preview)]);
      return { statuses, ...(await post(`/api/uploads/${to.uploadId}/confirm`, {})) };
    },
    { viewer, channel, type },
  );

test("a photo goes from a browser to the storage and back, for its uploader only", async ({
  page,
  playwright,
  baseURL,
}) => {
  const account = (ip: string) =>
    playwright.request.newContext({ baseURL, extraHTTPHeaders: { origin: baseURL!, "x-forwarded-for": ip } });
  const [mine, stranger] = [await account("10.7.7.1"), await account("10.7.7.2")];
  const [{ id: me }, { id: other }] = [await signUp(mine, "Pia"), await signUp(stranger, "Quinn")];
  const club = { name: "Photo walk", description: "", crest: "photo", colorPair: "petrol" };
  expect((await ask(mine, me, "/api/clubs", club)).status()).toBe(200);
  const [{ channelId: channel }] = await (await mine.get("/api/unread", { headers: { "x-viewer": me } })).json();

  await page.context().addCookies((await mine.storageState()).cookies);
  await page.goto("/guest");
  const ids: string[] = [];
  for (const type of ["image/jpeg", "image/png", "image/webp"]) {
    const added = await addPhoto(page, me, channel, type);
    expect(added).toEqual({ statuses: [200, 200], photo: { id: expect.any(String), type, width: 2048, height: 1365 } });
    ids.push(added.photo.id);
  }

  const { links } = await (await ask(mine, me, "/api/photos/links", { ids, version: "preview" })).json();
  expect(links).toHaveLength(3);
  const width = await page.evaluate(
    async (url) => (await createImageBitmap(await (await fetch(url)).blob())).width,
    links[0].url as string,
  );
  expect(width).toBe(800);
  expect((await fetch(links[0].url.split("?")[0])).status).toBe(403);

  // Someone else gets the same answers as for things that don't exist.
  const files = { full: { type: "image/png", bytes: 1 }, preview: { type: "image/png", bytes: 1 } };
  for (const [path, data] of [
    [`/api/channels/${channel}/photos`, files],
    [`/api/channels/${crypto.randomUUID()}/photos`, files],
    [`/api/uploads/${ids[0]}/confirm`, {}],
    [`/api/uploads/${crypto.randomUUID()}/confirm`, {}],
  ] as const)
    expect((await ask(stranger, other, path, data)).status(), path).toBe(404);
  expect(await (await ask(stranger, other, "/api/photos/links", { ids, version: "full" })).json()).toEqual({
    links: [],
  });
  expect((await ask(stranger, me, "/api/photos/links", { ids, version: "full" })).status()).toBe(401);
  expect((await ask(mine, me, "/api/photos/links", { ids, version: "huge" })).status()).toBe(400);
  await Promise.all([mine.dispose(), stranger.dispose()]);
});

test("the sweep runs with its secret", async ({ request }) => {
  const headers = { authorization: "Bearer only-for-tests-only-for-tests-only-for-tests" };
  const response = await request.get("/api/cron/storage", { headers });
  expect(await response.json()).toEqual({ done: expect.any(Number), failed: 0 });
});
