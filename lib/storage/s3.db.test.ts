import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { jpeg } from "../domain/image-testing.ts";
import { createStorage } from "./s3.ts";
import { createTestStorage, put, type TestStorage } from "./testing.ts";

let storage: TestStorage;
beforeAll(async () => {
  storage = await createTestStorage();
});
afterAll(async () => {
  vi.useRealTimers();
  await storage.drop();
});

const photo = jpeg(20, 10);
const planned = { type: "image/jpeg", bytes: photo.length } as const;
async function stored(key: string) {
  expect(await put(await storage.signPut(key, planned), photo, "image/jpeg")).toBe(200);
  return key;
}
/** Signs as if it were that long ago. Only the clock of the signature moves. */
async function ago<T>(seconds: number, sign: () => Promise<T>): Promise<T> {
  vi.useFakeTimers({ now: Date.now() - seconds * 1000, toFake: ["Date"] });
  try {
    return await sign();
  } finally {
    vi.useRealTimers();
  }
}

it("stores a file of our own server, which nobody can read without a link", async () => {
  await storage.write("links/one", photo, "image/jpeg");
  expect(await storage.read("links/one", photo.length)).toEqual(photo);
  expect((await fetch(storage.urlOf("links/one"))).status).toBe(403);
});

it("takes only the file that was announced", async () => {
  const url = await storage.signPut("incoming/one", planned);
  expect(await put(url, photo.subarray(1), "image/jpeg")).toBe(403);
  expect(await put(url, new Uint8Array([...photo, 0]), "image/jpeg")).toBe(403);
  expect(await put(url, photo, "text/html")).toBe(403);
  expect(await put(url.replace("incoming/one", "incoming/two"), photo, "image/jpeg")).toBe(403);
  expect(await storage.keys()).not.toContain("incoming/one");
  expect(await put(url, photo, "image/jpeg")).toBe(200);
});

it("stops taking it after five minutes", async () => {
  expect(await put(await ago(290, () => storage.signPut("incoming/late", planned)), photo, "image/jpeg")).toBe(200);
  expect(await put(await ago(310, () => storage.signPut("incoming/late", planned)), photo, "image/jpeg")).toBe(403);
});

it("shows a file for a minute, as the type we say and in no cache", async () => {
  await stored("c/open/one");
  const response = await fetch(await storage.signGet("c/open/one", "image/png"));
  expect(response.status).toBe(200);
  expect(response.headers.get("content-type")).toBe("image/png");
  expect(response.headers.get("cache-control")).toBe("private, no-store");
  expect(new Uint8Array(await response.arrayBuffer())).toEqual(photo);

  const status = async (seconds: number) =>
    (await fetch(await ago(seconds, () => storage.signGet("c/open/one", "image/png")))).status;
  expect([await status(50), await status(70)]).toEqual([200, 403]);
});

it("shows nothing without a signature, or with one that was changed", async () => {
  await stored("c/open/two");
  expect((await fetch(storage.urlOf("c/open/two"))).status).toBe(403);
  const url = await storage.signGet("c/open/one", "image/png");
  for (const [from, to] of [
    ["c/open/one", "c/open/two"],
    ["image%2Fpng", "text%2Fhtml"],
    ["X-Amz-Expires=60", "X-Amz-Expires=6000"],
  ] as const) {
    expect(url).toContain(from);
    expect((await fetch(url.replace(from, to))).status, to).toBe(403);
  }
});

it("copies, reads and removes", async () => {
  await stored("incoming/three");
  expect(await storage.copy("incoming/none", "c/open/three")).toBe(false);
  expect(await storage.copy("incoming/three", "c/open/three")).toBe(true);
  expect(await storage.read("c/open/three", photo.length)).toEqual(photo);
  expect(await storage.read("c/open/three", photo.length - 1)).toBeNull();
  await storage.remove("c/open/three");
  await storage.remove("c/open/three");
  await expect(storage.read("c/open/three", photo.length)).rejects.toThrow("404");
});

it("says so when the storage refuses us", async () => {
  const stranger = createStorage({ ...storage.settings, secretAccessKey: "wrong" });
  await expect(stranger.copy("incoming/three", "c/open/x")).rejects.toThrow("403");
  await expect(stranger.remove("incoming/three")).rejects.toThrow("403");
});
