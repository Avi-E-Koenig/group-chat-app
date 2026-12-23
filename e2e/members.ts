import { type Browser, expect, type Page } from "@playwright/test";
import { signUp } from "./mailbox";
import { stayOffline } from "./offline";

/** An account of its own, and a page of it. Offline, so it never reaches Ably. */
async function open({ browser, baseURL, viewport }: World, name: string) {
  const address = `10.7.${Math.floor(Math.random() * 254)}.${Math.floor(Math.random() * 254)}`;
  const context = await browser.newContext({ baseURL, viewport, extraHTTPHeaders: { "x-forwarded-for": address } });
  await stayOffline(context);
  const { id } = await signUp(context.request, name);
  const headers = { "x-viewer": id, origin: baseURL! };
  const send = async (method: "post" | "put" | "patch" | "delete", path: string, data: object) =>
    (await context.request[method](path, { headers, data })).status();
  const get = async (path: string) => (await context.request.get(path, { headers })).json();
  return { id, send, get, page: await context.newPage(), context };
}
type World = { browser: Browser; baseURL?: string; viewport: ReturnType<Page["viewportSize"]> };

/** Two of them in a new club with one channel. */
export async function clubOfTwo(world: World) {
  const [ann, ben] = [await open(world, "Ann Quiet"), await open(world, "Ben Awake")];
  const details = { name: "Night Swimmers", description: "", crest: "run", colorPair: "slate" };
  expect(await ann.send("post", "/api/clubs", details)).toBe(200);
  const [{ id: clubId, inviteCode, channels }] = (await ann.get("/api/clubs")).clubs;
  expect(await ben.send("post", "/api/clubs/join", { code: inviteCode })).toBe(200);
  return { ann, ben, clubId, channelId: channels[0].id as string };
}
