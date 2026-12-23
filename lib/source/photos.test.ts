import { afterEach, beforeEach, expect, it, type Mock, vi } from "vitest";
import type { Photo } from "../domain/photo.ts";
import { NoAccess } from "./no-access.ts";
import { createPhotos, type NewPhoto, type PhotosBackend } from "./photos.ts";

type Backend = NonNullable<PhotosBackend["photos"]>;

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

const blob = (size = 10) => new Blob(["x".repeat(size)], { type: "image/jpeg" });
const photo = (key: string): NewPhoto => ({
  ...{ key, type: "image/jpeg", width: 3, height: 2, full: blob(80), preview: blob(20) },
});

function setUp(overrides: Partial<{ [Name in keyof Backend]: Mock<Backend[Name]> }> = {}) {
  const backend = {
    upload: vi.fn<Backend["upload"]>(async (_channel, { key }) => ({ ...photo(key), id: `stored-${key}` })),
    links: vi.fn<Backend["links"]>(async (ids) => ({ links: ids.map((id) => ({ id, url: `link-${id}` })) })),
    download: vi.fn<Backend["download"]>(async () => blob()),
    ...overrides,
  };
  const photos = createPhotos({ photos: backend });
  const watch = (id: string, channelId = "open") => photos.store.watch(channelId, id, "preview", () => {});
  const status = (id: string) => photos.store.getView(id, "preview").status;
  return { ...backend, photos, watch, status };
}
const pass = (ms = 100) => vi.advanceTimersByTimeAsync(ms);

it("asks for the links of a screen together, and downloads each photo once", async () => {
  const { watch, links, download, status } = setUp();
  const stops = ["a", "b", "a"].map((id) => watch(id));
  expect(status("a")).toBe("loading");
  await pass();
  expect(links.mock.calls).toEqual([[["a", "b"], "preview"]]);
  expect([status("a"), status("b")]).toEqual(["ready", "ready"]);
  for (const stop of stops) stop();
  watch("a");
  await pass();
  expect(download).toHaveBeenCalledTimes(2);
});

it("asks for a link only when the download can begin, because it runs out in a minute", async () => {
  const arrive: (() => void)[] = [];
  const download = vi.fn(() => new Promise<Blob>((resolve) => arrive.push(() => resolve(blob()))));
  const { watch, links, photos } = setUp({ download });
  for (let i = 0; i < 10; i++) watch(`p${i}`);
  await pass();
  expect(links.mock.calls.map(([ids]) => ids.length)).toEqual([6]);
  // One they open doesn't wait for those.
  photos.store.watch("open", "p0", "full", () => {});
  await pass();
  expect(links).toHaveBeenLastCalledWith(["p0"], "full");
  for (const done of arrive.splice(0)) done();
  await pass();
  expect(links.mock.calls.at(-1)).toEqual([["p6", "p7", "p8", "p9"], "preview"]);
});

it("takes a new link when a download fails, and gives up after three", async () => {
  const { watch, links, status, photos } = setUp({ download: vi.fn(() => Promise.reject(new Error("403"))) });
  const stop = watch("a");
  await pass(60_000);
  expect(links).toHaveBeenCalledTimes(3);
  expect(status("a")).toBe("failed");
  await pass(3_600_000);
  expect(links).toHaveBeenCalledTimes(3);
  photos.store.retry("a", "preview");
  expect(status("a")).toBe("loading");
  await pass();
  expect(links).toHaveBeenCalledTimes(4);
  stop();
});

it("doesn't ask twice when it is looked at again while it loads or waits", async () => {
  const { watch, download } = setUp({ download: vi.fn(() => Promise.reject(new Error("offline"))) });
  watch("a")();
  const stop = watch("a");
  await pass(500);
  stop();
  watch("a");
  await pass(300);
  expect(download).toHaveBeenCalledTimes(1);
});

it("leaves alone what it may not see", async () => {
  const { watch, links, status } = setUp({ links: vi.fn(async () => ({ links: [] })) });
  watch("gone");
  await pass(60_000);
  expect(status("gone")).toBe("failed");
  expect(links).toHaveBeenCalledTimes(1);
});

it("stops asking after a refusal, and looks again later", async () => {
  const { watch, links, photos, status } = setUp();
  links.mockResolvedValueOnce({ refusal: "photos-paused" });
  const stop = watch("a");
  await pass();
  expect(photos.store.getView("a", "preview")).toEqual({ status: "refused", refusal: "photos-paused" });
  watch("b");
  await pass();
  expect(status("b")).toBe("refused");
  expect(links).toHaveBeenCalledTimes(1);
  await pass(10 * 60_000);
  stop();
  watch("a");
  await pass();
  expect(status("a")).toBe("ready");
});

it("forgets the photos of a channel they are no longer in, also one still on its way", async () => {
  let arrive: (file: Blob) => void = () => {};
  const { watch, status, photos, download } = setUp();
  watch("here", "other");
  watch("a");
  await pass();
  const { url } = photos.store.getView("a", "preview") as { url: string };
  download.mockImplementationOnce(() => new Promise((resolve) => (arrive = resolve)));
  watch("late");
  await pass();
  photos.drop("open");
  arrive(blob());
  await pass();
  expect([status("a"), status("late"), status("here")]).toEqual(["loading", "loading", "ready"]);
  vi.useRealTimers();
  await expect(fetch(url)).rejects.toThrow();
});

it("lets go of the oldest when it holds too much, but not of what is looked at", async () => {
  const large = () => Object.defineProperty(blob(), "size", { value: 100 * 1024 * 1024 });
  const { watch, status, download } = setUp({ download: vi.fn(async () => large()) });
  const stop = watch("a");
  watch("b");
  await pass();
  expect([status("a"), status("b")]).toEqual(["ready", "ready"]);
  stop();
  expect([status("a"), status("b")]).toEqual(["loading", "ready"]);
  watch("a");
  await pass();
  expect(status("a")).toBe("ready");
  expect(download).toHaveBeenCalledTimes(3);
});

it("reports the progress, and uploads only what is missing on the next attempt", async () => {
  const { photos, upload } = setUp();
  const seen: (number | null)[] = [];
  photos.start("open", "m", [photo("a"), photo("b")]);
  photos.store.watchProgress("m", () => seen.push(photos.store.getProgress("m")));
  let isOffline = true;
  upload.mockImplementation(async (_channel, { key }, { onProgress }): Promise<Photo> => {
    onProgress(50);
    await Promise.resolve();
    if (key === "b" && isOffline) throw new Error("offline");
    return { ...photo(key), id: `stored-${key}` };
  });
  await expect(photos.upload("m")).rejects.toThrow("offline");
  expect(photos.store.getProgress("m")).toBeNull();
  isOffline = false;
  expect(await photos.upload("m")).toEqual([{ id: "stored-a" }, { id: "stored-b" }]);
  expect(upload.mock.calls.map(([, { key }]) => key)).toEqual(["a", "b", "b"]);
  expect(seen).toContain(75);
  // Theirs is never downloaded.
  expect(photos.store.getView("stored-a", "full").status).toBe("ready");
  photos.forget("m");
  await photos.upload("m");
  expect(upload).toHaveBeenCalledTimes(5);
});

it("ends an upload when access is lost", async () => {
  const { photos, upload } = setUp();
  upload.mockImplementation((_channel, _photo, { signal }) => {
    return new Promise((_, reject) => signal.addEventListener("abort", () => reject(new NoAccess())));
  });
  photos.start("open", "m", [photo("a")]);
  const sending = expect(photos.upload("m")).rejects.toThrow(NoAccess);
  photos.drop("open");
  await sending;
  expect(photos.store.getView("a", "preview").status).toBe("loading");
});

it("does nothing while photos are off", async () => {
  const { store } = createPhotos({ photos: null });
  store.watch("open", "a", "preview", () => {})();
  expect(store).toMatchObject({ canAdd: false });
  expect(store.getView("a", "preview").status).toBe("off");
});
