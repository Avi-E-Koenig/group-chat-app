import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { SearchPage } from "../domain/search.ts";
import { createSearch, type SearchBackend } from "./search.ts";

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

const hit = (id: string, channelId = "open") => ({
  channelId,
  row: {
    id,
    seq: 1,
    authorId: "ben",
    body: id,
    createdAt: "2027-01-10T10:00:00.000Z",
    edited: false,
    deleted: false,
    rev: 0,
  },
});
const page = (...hits: SearchPage["hits"]): SearchPage => ({ hits, hasMore: false });

function start(channels = new Set(["open", "secret"])) {
  const searchMessages = vi.fn<SearchBackend["searchMessages"]>(async () => page(hit("a"), hit("b", "secret")));
  const { store, drop, settle } = createSearch({ searchMessages }, (id) => channels.has(id));
  const stop = store.subscribe(() => {});
  const ids = () => store.getView().hits.map(({ row }) => row.id);
  return { searchMessages, store, drop, settle, stop, ids, channels };
}

it("waits until they pause, and asks once", async () => {
  const { store, searchMessages, ids } = start();
  for (const text of ["f", "fl", "fle"]) store.look("run", text);
  expect(store.getView().status).toBe("loading");
  await vi.advanceTimersByTimeAsync(200);
  expect(searchMessages.mock.calls).toEqual([["run", "fle", null]]);
  expect(ids()).toEqual(["a", "b"]);
});

it("ignores an answer to what they typed before", async () => {
  const { store, searchMessages, ids } = start();
  const slow = Promise.withResolvers<SearchPage>();
  searchMessages.mockReturnValueOnce(slow.promise).mockResolvedValueOnce(page(hit("new")));
  store.look("run", "old");
  await vi.advanceTimersByTimeAsync(200);
  store.look("run", "new");
  await vi.advanceTimersByTimeAsync(200);
  slow.resolve(page(hit("old")));
  await vi.advanceTimersByTimeAsync(0);
  expect(ids()).toEqual(["new"]);
});

it("drops the results of a channel they lost, also from an answer that was on its way", async () => {
  const { store, searchMessages, drop, ids, channels } = start();
  store.look("run", "a");
  await vi.advanceTimersByTimeAsync(200);
  channels.delete("secret");
  drop("secret");
  expect(ids()).toEqual(["a"]);
  searchMessages.mockResolvedValueOnce(page(hit("c", "secret"), hit("d")));
  store.look("run", "ab");
  await vi.advanceTimersByTimeAsync(200);
  expect(ids()).toEqual(["d"]);
});

it("keeps out a channel that turned them away until it is known whether they are in it", async () => {
  const { store, searchMessages, drop, settle, ids } = start();
  const slow = Promise.withResolvers<SearchPage>();
  searchMessages.mockReturnValueOnce(slow.promise);
  store.look("run", "a");
  await vi.advanceTimersByTimeAsync(200);
  // The list of channels still has it.
  drop("secret");
  slow.resolve(page(hit("a"), hit("b", "secret")));
  await vi.advanceTimersByTimeAsync(0);
  expect(ids()).toEqual(["a"]);
  settle("secret");
  store.look("run", "ab");
  await vi.advanceTimersByTimeAsync(200);
  expect(ids()).toEqual(["a", "b"]);
});

it("refuses too much without asking, and shows nothing that was found before", async () => {
  const { store, searchMessages } = start();
  store.look("run", "a");
  await vi.advanceTimersByTimeAsync(200);
  store.look("run", "a b c d e f g h i j k");
  await vi.advanceTimersByTimeAsync(200);
  expect(store.getView()).toMatchObject({ status: "refused", hits: [], hasMore: false });
  expect(searchMessages).toHaveBeenCalledOnce();
});

it("shows no old results as the answer when a search fails, and tries again", async () => {
  const { store, searchMessages, ids } = start();
  store.look("run", "a");
  await vi.advanceTimersByTimeAsync(200);
  searchMessages.mockRejectedValueOnce(new Error("offline"));
  store.look("run", "ab");
  await vi.advanceTimersByTimeAsync(200);
  expect(store.getView()).toMatchObject({ status: "failed", hits: [] });
  store.retry();
  await vi.advanceTimersByTimeAsync(0);
  expect(ids()).toEqual(["a", "b"]);
});

it("keeps the results when only the next page fails", async () => {
  const { store, searchMessages, ids } = start();
  searchMessages.mockResolvedValueOnce({ hits: [hit("a")], hasMore: true }).mockRejectedValueOnce(new Error("offline"));
  store.look("run", "a");
  await vi.advanceTimersByTimeAsync(200);
  store.loadMore();
  await vi.advanceTimersByTimeAsync(0);
  expect(store.getView()).toMatchObject({ status: "ready", more: "failed" });
  searchMessages.mockResolvedValueOnce(page(hit("z")));
  store.loadMore();
  await vi.advanceTimersByTimeAsync(0);
  expect(ids()).toEqual(["a", "z"]);
});

it("keeps nothing once the dialog has closed", async () => {
  const { store, stop } = start();
  store.look("run", "a");
  await vi.advanceTimersByTimeAsync(200);
  stop();
  expect(store.getView()).toMatchObject({ status: "idle", hits: [] });
});
