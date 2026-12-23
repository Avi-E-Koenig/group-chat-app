import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Activity, ActivityPage } from "../domain/activity.ts";
import { type ActivityBackend, createActivity } from "./activity.ts";

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());
const flush = () => vi.advanceTimersByTimeAsync(0);

const item = (id: string, channelId = "open"): Activity => ({
  ...{ id, channelId, createdAt: "2027-01-10T10:00:00.000Z", kind: "mention" },
  row: {
    ...{ id, seq: 1, authorId: "ben", body: id, createdAt: "2027-01-10T10:00:00.000Z" },
    ...{ edited: false, deleted: false, rev: 0 },
  },
});
const page = (...ids: string[]): ActivityPage => ({ items: ids.map((id) => item(id)), hasMore: false });
const more = (...ids: string[]): ActivityPage => ({ ...page(...ids), hasMore: true });

function start(first: ActivityPage = page("a")) {
  const channels = new Set(["open", "secret"]);
  const read = new Set<string>();
  const fetchActivity = vi.fn<ActivityBackend["fetchActivity"]>(async () => first);
  const activity = createActivity(
    { fetchActivity },
    { isIn: (id) => channels.has(id), isNew: ({ id }) => !read.has(id) },
  );
  const stop = activity.store.subscribe(() => {});
  const ids = () => activity.store.getView().items.map(({ id }) => id);
  return { ...activity, fetchActivity, channels, read, stop, ids };
}

it("shows what is new until it is read, without asking the server", async () => {
  const { store, refresh, read, fetchActivity } = start();
  await flush();
  expect(store.getView().items[0]!.isNew).toBe(true);
  read.add("a");
  refresh();
  expect(store.getView().items[0]!.isNew).toBe(false);
  expect(fetchActivity).toHaveBeenCalledTimes(1);
});

it("looks at once after the first hint, then once in a while, and a last time at the end", async () => {
  const { look, fetchActivity, ids } = start();
  await flush();
  fetchActivity.mockClear();
  look();
  expect(fetchActivity).toHaveBeenCalledTimes(1);
  for (let i = 0; i < 39; i++) {
    await vi.advanceTimersByTimeAsync(100);
    look();
  }
  expect(fetchActivity).toHaveBeenCalledTimes(2);
  fetchActivity.mockResolvedValue(page("b", "a"));
  await vi.advanceTimersByTimeAsync(60_000);
  expect(fetchActivity).toHaveBeenCalledTimes(3);
  expect(ids()).toEqual(["b", "a"]);
});

it("looks once more when something happens while it is looking", async () => {
  const { look, fetchActivity, ids } = start();
  look();
  look();
  fetchActivity.mockResolvedValue(page("b", "a"));
  await flush();
  expect(fetchActivity).toHaveBeenCalledTimes(2);
  expect(ids()).toEqual(["b", "a"]);
});

it("doesn't bring back what they lost when they leave a channel and return while it loads", async () => {
  const { look, drop, settle, fetchActivity, ids } = start();
  await flush();
  const slow = Promise.withResolvers<ActivityPage>();
  fetchActivity.mockReturnValueOnce(slow.promise);
  look();
  drop("secret");
  settle("secret");
  slow.resolve({ items: [item("a"), item("b", "secret")], hasMore: false });
  await flush();
  expect(ids()).toEqual(["a"]);
});

it("lets go of what it couldn't read again, and gets it back later", async () => {
  const { store, look, fetchActivity, ids } = start(more("a", "gone"));
  await flush();
  fetchActivity.mockResolvedValueOnce(page("b"));
  store.loadMore();
  await flush();
  fetchActivity.mockResolvedValueOnce(more("a")).mockRejectedValueOnce(new Error("offline"));
  look();
  await flush();
  expect(ids()).toEqual(["a"]);
  expect(store.getView()).toMatchObject({ status: "ready", hasMore: true, more: "failed" });
  fetchActivity.mockResolvedValueOnce(more("a")).mockResolvedValueOnce(page("b"));
  await vi.advanceTimersByTimeAsync(5_000);
  expect(ids()).toEqual(["a", "b"]);
});

it("loads as many pages as they had when they come back", async () => {
  const { store, stop, fetchActivity, ids } = start();
  await flush();
  stop();
  fetchActivity.mockResolvedValueOnce(more("a")).mockResolvedValueOnce(more("b"));
  store.restore(2);
  store.subscribe(() => {});
  await flush();
  expect(ids()).toEqual(["a", "b"]);
  expect(store.getView().pages).toBe(2);
});

it("reads every page again that is on screen, so nothing deleted stays", async () => {
  const { store, look, fetchActivity, ids } = start(more("a", "b"));
  await flush();
  fetchActivity.mockResolvedValueOnce(page("c", "d"));
  store.loadMore();
  await flush();
  expect(ids()).toEqual(["a", "b", "c", "d"]);
  expect(fetchActivity.mock.lastCall![0]).toMatchObject({ id: "b" });
  fetchActivity.mockResolvedValueOnce(more("a", "b")).mockResolvedValueOnce(page("d"));
  look();
  await flush();
  expect(ids()).toEqual(["a", "b", "d"]);
});

it("drops a lost channel at once, also from an answer that was on its way", async () => {
  const both = { items: [item("a"), item("b", "secret")], hasMore: false };
  const { look, drop, settle, fetchActivity, ids } = start(both);
  await flush();
  expect(ids()).toEqual(["a", "b"]);
  const slow = Promise.withResolvers<ActivityPage>();
  fetchActivity.mockReturnValueOnce(slow.promise);
  look();
  drop("secret");
  expect(ids()).toEqual(["a"]);
  slow.resolve(both);
  await flush();
  expect(ids()).toEqual(["a"]);
  settle("secret");
  await vi.advanceTimersByTimeAsync(2_000);
  expect(ids()).toEqual(["a", "b"]);
});

it("says that it didn't load, and tries again by itself or when asked", async () => {
  const { store, fetchActivity, ids } = start();
  fetchActivity.mockRejectedValue(new Error("offline"));
  store.subscribe(() => {});
  await flush();
  // The first request had already left.
  expect(ids()).toEqual(["a"]);

  const other = start();
  other.stop();
  other.fetchActivity.mockRejectedValueOnce(new Error("offline"));
  other.store.subscribe(() => {});
  await flush();
  expect(other.store.getView().status).toBe("failed");
  other.store.retry();
  await flush();
  expect(other.ids()).toEqual(["a"]);
});

it("keeps what is there when the next page or a second look fails, and looks again", async () => {
  const { store, look, fetchActivity, ids } = start(more("a"));
  await flush();
  fetchActivity.mockRejectedValueOnce(new Error("offline"));
  store.loadMore();
  await flush();
  expect(store.getView()).toMatchObject({ status: "ready", more: "failed" });
  expect(ids()).toEqual(["a"]);
  fetchActivity.mockRejectedValueOnce(new Error("offline"));
  look();
  await flush();
  expect(ids()).toEqual(["a"]);
  fetchActivity.mockResolvedValue(page());
  await vi.advanceTimersByTimeAsync(5_000);
  expect(ids()).toEqual([]);
});

it("keeps nothing and asks nothing once nobody is looking", async () => {
  const { store, look, stop, fetchActivity, ids } = start();
  await flush();
  stop();
  expect(ids()).toEqual([]);
  look();
  await flush();
  expect(fetchActivity).toHaveBeenCalledTimes(1);
  expect(store.getView().status).toBe("loading");
});
