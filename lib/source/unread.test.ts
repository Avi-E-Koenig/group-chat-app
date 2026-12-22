import { afterEach, beforeEach, expect, it, onTestFinished, vi } from "vitest";
import type { Backend, WatchEvent } from "./chat-source.ts";
import { createUnread } from "./unread.ts";

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());
const flush = () => vi.advanceTimersByTimeAsync(0);
const at = (latestSeq: number, readSeq: number, count = latestSeq - readSeq) => [
  { channelId: "a", latestSeq, readSeq, count, mentions: 0 },
];

function start(first = at(5, 3)) {
  let tell: (event: WatchEvent) => void = () => {};
  const follow = vi.fn();
  const stop = vi.fn();
  const backend = {
    fetchUnread: vi.fn<Backend["fetchUnread"]>(async () => first),
    markRead: vi.fn<Backend["markRead"]>(async () => {}),
    watch: vi.fn<Backend["watch"]>((listen) => ((tell = listen), { follow, stop })),
  };
  const onRead = vi.fn();
  const unread = createUnread(backend, { onRead, onClubs: () => {}, isClosed: (id) => id === "closed" });
  const leave = unread.store.subscribe(() => {});
  return { backend, unread, onRead, follow, stop, leave, tell: (event: WatchEvent) => tell(event) };
}
const countOf = ({ unread }: ReturnType<typeof start>) => unread.store.getCounts().get("a")?.count ?? 0;

it("asks once more, not once each, for a burst of messages", async () => {
  const t = start();
  await flush();
  t.backend.fetchUnread.mockClear();
  for (let i = 0; i < 20; i++) t.tell({ type: "changed" });
  await flush();
  expect(t.backend.fetchUnread).toHaveBeenCalledTimes(2);
  expect(t.follow).toHaveBeenLastCalledWith(["a"]);
});

it("notes where something was sent, by anyone, since the first look", async () => {
  const row = (channelId: string, latestSeq: number) => ({ ...at(latestSeq, latestSeq)[0]!, channelId });
  const t = start([row("a", 5), row("b", 2)]);
  await flush();
  expect([...t.unread.store.getMoved()]).toEqual([]);
  for (const rows of [
    [row("a", 6), row("b", 2)],
    [row("a", 6), row("b", 3)],
    [row("a", 6), row("b", 3), row("new", 1)],
  ]) {
    t.backend.fetchUnread.mockResolvedValueOnce(rows);
    t.tell({ type: "changed" });
    await flush();
  }
  const moved = t.unread.store.getMoved();
  expect([...moved.keys()].sort((a, b) => moved.get(b)! - moved.get(a)!)).toEqual(["b", "a"]);
});

it("doesn't bring a count back when an older answer arrives after reading", async () => {
  const t = start();
  await flush();
  expect(countOf(t)).toBe(2);
  let answer!: (rows: ReturnType<typeof at>) => void;
  t.backend.fetchUnread.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)));
  t.tell({ type: "changed" });
  t.unread.markRead("a", 5);
  expect(countOf(t)).toBe(0);
  answer(at(5, 3));
  await flush();
  expect(countOf(t)).toBe(0);
});

it("saves the furthest position, one request at a time, and again after a failure", async () => {
  const t = start(at(9, 3));
  await flush();
  t.backend.markRead.mockRejectedValueOnce(new Error("offline"));
  t.unread.markRead("a", 4);
  t.unread.markRead("a", 6);
  t.unread.markRead("a", 5);
  await flush();
  expect(t.backend.markRead).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(1000);
  expect(t.backend.markRead.mock.calls).toEqual([
    ["a", 4],
    ["a", 6],
  ]);
  t.unread.markRead("a", 6);
  await flush();
  expect(t.backend.markRead).toHaveBeenCalledTimes(2);
});

it("takes a read on another device from the notice alone, when it covers everything", async () => {
  const t = start();
  await flush();
  t.backend.fetchUnread.mockClear();
  t.tell({ type: "read", channelId: "a", seq: 5 });
  expect(countOf(t)).toBe(0);
  expect(t.onRead).toHaveBeenLastCalledWith("a", 5);
  await flush();
  expect(t.backend.fetchUnread).not.toHaveBeenCalled();
});

it("tries again when the server is down, and stops when nobody watches", async () => {
  const t = start();
  await flush();
  t.backend.fetchUnread.mockRejectedValue(new Error("down"));
  t.tell({ type: "changed" });
  await vi.advanceTimersByTimeAsync(1000);
  const calls = t.backend.fetchUnread.mock.calls.length;
  await vi.advanceTimersByTimeAsync(2000);
  expect(t.backend.fetchUnread.mock.calls.length).toBe(calls + 1);
  t.leave();
  expect(t.stop).toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(60_000);
  expect(t.backend.fetchUnread.mock.calls.length).toBe(calls + 1);
});

it("asks again when an answer is older than a read that covered only part of it", async () => {
  const t = start(at(10, 0));
  await flush();
  t.backend.fetchUnread.mockResolvedValueOnce(at(11, 0)).mockResolvedValue(at(11, 10));
  t.tell({ type: "read", channelId: "a", seq: 10 });
  expect(countOf(t)).toBe(0);
  t.tell({ type: "changed" });
  await flush();
  expect(countOf(t)).toBe(1);
  expect(t.backend.fetchUnread).toHaveBeenCalledTimes(3);
});

it("drops the count of a channel they were turned away from", async () => {
  const t = start();
  await flush();
  t.backend.fetchUnread.mockResolvedValue([]);
  t.unread.drop("a");
  expect(countOf(t)).toBe(0);
  await flush();
  expect(countOf(t)).toBe(0);
});

it("doesn't keep asking a server that never agrees", async () => {
  const t = start(at(9, 3));
  await flush();
  t.backend.fetchUnread.mockClear();
  t.unread.markRead("a", 6);
  await vi.advanceTimersByTimeAsync(60_000);
  expect(t.backend.fetchUnread).toHaveBeenCalledTimes(2);
  expect(countOf(t)).toBe(3);
});

it("doesn't show that count again when an older answer arrives", async () => {
  const t = start();
  await flush();
  let answer!: (rows: ReturnType<typeof at>) => void;
  t.backend.fetchUnread
    .mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)))
    .mockRejectedValue(new Error("down"));
  t.tell({ type: "changed" });
  t.unread.drop("a");
  answer(at(9, 3));
  await flush();
  expect(countOf(t)).toBe(0);
});

it("stops saving how far they read in a channel they lost", async () => {
  const t = start();
  await flush();
  t.backend.markRead.mockRejectedValue(new Error("refused"));
  t.unread.markRead("a", 5);
  t.unread.drop("a");
  await vi.advanceTimersByTimeAsync(120_000);
  expect(t.backend.markRead).toHaveBeenCalledTimes(1);
  expect(t.unread.readUpTo("a")).toBe(3);
});

it("listens to every channel except closed conversations", async () => {
  const follow = vi.fn();
  const row = (channelId: string) => ({ channelId, latestSeq: 1, readSeq: 0, count: 1, mentions: 0 });
  const backend = {
    fetchUnread: async () => [row("open"), row("closed")],
    markRead: async () => {},
    watch: () => ({ follow, stop() {} }),
  };
  const unread = createUnread(backend, { onRead() {}, onClubs() {}, isClosed: (id) => id === "closed" });
  onTestFinished(unread.store.subscribe(() => {}));
  await vi.waitFor(() => expect(follow).toHaveBeenCalledWith(["open"]));
  expect([...unread.store.getCounts().keys()]).toEqual(["open", "closed"]);
});
