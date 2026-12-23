import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { type CardImagesBackend, createCardImages } from "./card-images.ts";

const revoked: string[] = [];
beforeEach(() => {
  revoked.length = 0;
  let made = 0;
  vi.stubGlobal("fetch", async (url: string) => new Response("image", { status: url.includes("broken") ? 403 : 200 }));
  vi.spyOn(URL, "createObjectURL").mockImplementation(() => `blob:${++made}`);
  vi.spyOn(URL, "revokeObjectURL").mockImplementation((url) => void revoked.push(url));
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function start() {
  const fetchCardImages = vi.fn<CardImagesBackend["fetchCardImages"]>(async (ids) =>
    ids.filter((id) => id !== "hidden").map((id) => ({ id, url: `https://storage.example/${id}` })),
  );
  return { fetchCardImages, ...createCardImages({ fetchCardImages }) };
}

it("asks once for cards that show together, and keeps what it got", async () => {
  const { store, fetchCardImages } = start();
  const all = await Promise.all(["a", "b", "a"].map((id) => store.load("open", id)));
  expect(all).toEqual(["blob:1", "blob:2", "blob:1"]);
  expect(await store.load("open", "a")).toBe("blob:1");
  expect(fetchCardImages.mock.calls).toEqual([[["a", "b"]]]);
});

it("asks for at most 50 at a time", async () => {
  const { store, fetchCardImages } = start();
  await Promise.all(Array.from({ length: 70 }, (_, i) => store.load("open", String(i))));
  expect(fetchCardImages.mock.calls.map(([ids]) => ids.length)).toEqual([50, 20]);
});

it("has nothing for an image that is hidden, broken or can't be asked for, and tries again next time", async () => {
  const { store, fetchCardImages } = start();
  expect(await Promise.all(["hidden", "broken"].map((id) => store.load("open", id)))).toEqual([null, null]);
  fetchCardImages.mockRejectedValueOnce(new Error("offline"));
  expect(await store.load("open", "a")).toBeNull();
  expect(await store.load("open", "a")).toBe("blob:1");
});

it("forgets the images of a channel they have lost, also one that is still loading", async () => {
  const { store, drop } = start();
  await Promise.all([store.load("secret", "a"), store.load("open", "b")]);
  const loading = store.load("secret", "c");
  drop("secret");
  expect(await loading).toBeNull();
  await vi.waitFor(() => expect(revoked).toEqual(["blob:1", "blob:3"]));
  expect(await store.load("open", "b")).toBe("blob:2");
});

it("keeps 100 at most", async () => {
  const { store } = start();
  for (const i of Array(3).keys())
    await Promise.all(Array.from({ length: 40 }, (_, j) => store.load("open", `${i} ${j}`)));
  expect(revoked).toHaveLength(20);
});
