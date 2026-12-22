import { afterEach, beforeEach, expect, it, type Mock, vi } from "vitest";
import type { Row } from "../domain/chat.ts";
import { type Backend, type BackendEvent, createChatSource, NoAccess } from "./chat-source.ts";

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

const row = (seq: number, extra: Partial<Row> = {}): Row => ({
  id: `m${seq}`,
  seq,
  authorId: "ben",
  body: `message ${seq}`,
  createdAt: "2027-01-10T10:00:00.000Z",
  ...extra,
});

function open(overrides: Partial<Pick<Backend, "send">> & { fetchMessages?: Mock<Backend["fetchMessages"]> } = {}) {
  let listen: (event: BackendEvent) => void = () => {};
  const backend = {
    viewerId: "ann",
    fetchMessages: vi.fn<Backend["fetchMessages"]>(async () => ({ rows: [row(1)], latestSeq: 1 })),
    send: vi.fn<Backend["send"]>(async (m) => row(2, { authorId: "ann", body: m.body, clientMsgId: m.clientMsgId })),
    sendTyping: vi.fn<Backend["sendTyping"]>(),
    connect: vi.fn<Backend["connect"]>((_id, next) => {
      listen = next;
      return () => {};
    }),
    ...overrides,
  };
  const channel = createChatSource(backend).channel("open");
  const stop = channel.subscribe(() => {});
  return { backend, channel, stop, hear: (event: BackendEvent) => listen(event) };
}
const flush = () => vi.advanceTimersByTimeAsync(0);

it("keeps a failed message, and sends the same one on retry", async () => {
  const send = vi.fn<Backend["send"]>().mockRejectedValueOnce(new Error("offline"));
  const { channel } = open({ send });
  await flush();
  channel.send("hello");
  await flush();
  const failed = channel.getView().messages.at(-1)!;
  expect(failed).toMatchObject({ body: "hello", state: "failed" });

  send.mockImplementation(async (m) => row(2, { authorId: "ann", body: m.body }));
  channel.retry(failed.key);
  await flush();
  expect(channel.getView().messages.at(-1)).toMatchObject({ key: failed.key, state: "sent" });
  expect(new Set(send.mock.calls.map(([message]) => message.clientMsgId)).size).toBe(1);
});

it("lets you discard a failed message", async () => {
  const { channel } = open({ send: () => Promise.reject(new Error("offline")) });
  await flush();
  channel.send("never mind");
  await flush();
  channel.discard(channel.getView().messages.at(-1)!.key);
  expect(channel.getView().messages).toHaveLength(1);
});

it("backs off while the server is down, and never polls once it has answered", async () => {
  const fetchMessages = vi.fn<Backend["fetchMessages"]>().mockRejectedValue(new Error("down"));
  const { channel } = open({ fetchMessages });
  await vi.advanceTimersByTimeAsync(2999);
  expect(fetchMessages).toHaveBeenCalledTimes(2);
  await vi.advanceTimersByTimeAsync(1);
  expect(fetchMessages).toHaveBeenCalledTimes(3);
  expect(channel.getView().status).toBe("loading");

  fetchMessages.mockResolvedValue({ rows: [row(1)], latestSeq: 1 });
  await vi.advanceTimersByTimeAsync(5000);
  expect(channel.getView().status).toBe("ready");
  const calls = fetchMessages.mock.calls.length;
  await vi.advanceTimersByTimeAsync(3_600_000);
  expect(fetchMessages).toHaveBeenCalledTimes(calls);
});

it("clears what was loaded when access is lost, and comes back when it returns", async () => {
  const { backend, channel, hear } = open();
  await flush();
  expect(channel.getView().messages).toHaveLength(1);
  backend.fetchMessages.mockRejectedValueOnce(new NoAccess());
  hear({ type: "resync" });
  await flush();
  expect(channel.getView()).toMatchObject({ status: "no-access", messages: [] });
  hear({ type: "resync" });
  await flush();
  expect(channel.getView().status).toBe("ready");
});

it("shows typing until it goes quiet or the message lands, and never your own", async () => {
  const { backend, channel, hear } = open();
  await flush();
  hear({ type: "typing", userId: "ann" });
  hear({ type: "typing", userId: "ben" });
  hear({ type: "typing", userId: "cat" });
  expect(channel.getView().typing).toEqual(["ben", "cat"]);
  backend.fetchMessages.mockResolvedValueOnce({ rows: [row(2)], latestSeq: 2 });
  hear({ type: "hint", seq: 2 });
  await flush();
  expect(channel.getView().typing).toEqual(["cat"]);
  await vi.advanceTimersByTimeAsync(4000);
  expect(channel.getView().typing).toEqual([]);
});

it("tells others you're typing at most every two seconds", async () => {
  const { backend, channel } = open();
  for (let i = 0; i < 30; i++) {
    channel.typed();
    await vi.advanceTimersByTimeAsync(100);
  }
  expect(backend.sendTyping).toHaveBeenCalledTimes(2);
});

function deferred<T>() {
  let resolve!: (value: T) => void, reject!: (error: unknown) => void;
  const promise = new Promise<T>((yes, no) => ((resolve = yes), (reject = no)));
  return { promise, resolve, reject };
}
type Page = Awaited<ReturnType<Backend["fetchMessages"]>>;

it("doesn't show old messages while it checks access again on reopening", async () => {
  const { backend, channel, stop } = open();
  await flush();
  stop();
  backend.fetchMessages.mockRejectedValueOnce(new NoAccess());
  const seen: number[] = [];
  channel.subscribe(() => seen.push(channel.getView().messages.length));
  expect(channel.getView()).toMatchObject({ status: "loading", messages: [] });
  await flush();
  expect(channel.getView().status).toBe("no-access");
  expect(seen.every((count) => count === 0)).toBe(true);
});

it("stays empty when a send is confirmed after access was lost", async () => {
  const sending = deferred<Row>();
  const { backend, channel, hear } = open({ send: vi.fn(() => sending.promise) });
  await flush();
  channel.send("too late");
  hear({ type: "typing", userId: "ben" });
  hear({ type: "online", ids: ["ben"] });
  backend.fetchMessages.mockRejectedValueOnce(new NoAccess());
  hear({ type: "resync" });
  await flush();
  sending.resolve(row(2));
  await flush();
  expect(channel.getView()).toEqual({ status: "no-access", messages: [], typing: [], online: [], connected: true });
});

it("ignores a refusal that is older than the news that access is back", async () => {
  const old = deferred<Page>();
  const { backend, channel, hear } = open({ fetchMessages: vi.fn(() => old.promise) });
  backend.fetchMessages.mockResolvedValue({ rows: [row(1)], latestSeq: 1 });
  hear({ type: "resync" });
  old.reject(new NoAccess());
  await flush();
  expect(channel.getView().status).toBe("ready");
});

it("ignores answers and failures from an earlier visit", async () => {
  const old = deferred<Page>();
  const { backend, channel, stop } = open({ fetchMessages: vi.fn(() => old.promise) });
  stop();
  backend.fetchMessages.mockResolvedValue({ rows: [row(7)], latestSeq: 7 });
  channel.subscribe(() => {});
  old.reject(new NoAccess());
  await flush();
  expect(channel.getView().messages.map(({ body }) => body)).toEqual(["message 7"]);
  const calls = backend.fetchMessages.mock.calls.length;
  await vi.advanceTimersByTimeAsync(60_000);
  expect(backend.fetchMessages).toHaveBeenCalledTimes(calls);
});

it("shows nothing that happens in a channel after access is lost", async () => {
  const { backend, channel, hear } = open();
  await flush();
  backend.fetchMessages.mockRejectedValueOnce(new NoAccess());
  hear({ type: "resync" });
  await flush();
  hear({ type: "online", ids: ["ben"] });
  hear({ type: "typing", userId: "ben" });
  hear({ type: "hint", seq: 5 });
  await flush();
  expect(channel.getView()).toMatchObject({ status: "no-access", online: [], typing: [], messages: [] });
});

it("doesn't show a send that is confirmed while the channel is closed, until it is loaded again", async () => {
  const sending = deferred<Row>();
  const { backend, channel, stop } = open({ send: vi.fn(() => sending.promise) });
  await flush();
  channel.send("bye");
  stop();
  sending.resolve(row(2, { body: "bye" }));
  await flush();
  expect(channel.getView().messages).toEqual([]);
  backend.fetchMessages.mockResolvedValueOnce({ rows: [row(1), row(2, { body: "bye" })], latestSeq: 2 });
  channel.subscribe(() => {});
  await flush();
  expect(channel.getView().messages.map(({ body }) => body)).toEqual(["message 1", "bye"]);
});
