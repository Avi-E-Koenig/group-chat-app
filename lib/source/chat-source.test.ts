import { afterEach, beforeEach, describe, expect, it, type Mock, vi } from "vitest";
import type { Home, Row } from "../domain/chat.ts";
import { type Backend, type BackendEvent, createChatSource, NoAccess } from "./chat-source.ts";

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

const NO_CLUBS = { clubs: [], people: [] };
const row = (seq: number, extra: Partial<Row> = {}): Row => ({
  id: `m${seq}`,
  seq,
  authorId: "ben",
  body: `message ${seq}`,
  createdAt: "2027-01-10T10:00:00.000Z",
  edited: false,
  deleted: false,
  rev: 0,
  ...extra,
});

function open(
  overrides: Partial<Pick<Backend, "send" | "react" | "photos">> & {
    fetchMessages?: Mock<Backend["fetchMessages"]>;
  } = {},
  home: Home = NO_CLUBS,
) {
  let listen: (event: BackendEvent) => void = () => {};
  const backend = {
    viewerId: "ann",
    clubs: {
      fetchHome: async () => NO_CLUBS,
      create: vi.fn(),
      edit: vi.fn(),
      resetInvite: vi.fn(),
      removeFromClub: vi.fn(),
      setRole: vi.fn(async () => {}),
      deleteClub: vi.fn(),
      createChannel: vi.fn(),
      editChannel: vi.fn(),
      deleteChannel: vi.fn(),
      addToChannel: vi.fn(),
      removeFromChannel: vi.fn(),
      planMeetup: vi.fn(),
      editMeetup: vi.fn(),
      cancelMeetup: vi.fn(),
      setGoing: vi.fn(),
      seeMeetups: vi.fn(),
      editProfile: vi.fn(),
      setLevel: vi.fn(),
      setClubMuted: vi.fn(),
      setQuietHours: vi.fn(),
      fetchQuietUntil: vi.fn(),
      sendDirect: vi.fn(),
    },
    fetchMessages: vi.fn<Backend["fetchMessages"]>(async () => ({ rows: [row(1)], latestSeq: 1 })),
    send: vi.fn<Backend["send"]>(async (m) => row(2, { authorId: "ann", body: m.body, clientMsgId: m.clientMsgId })),
    fetchOlder: vi.fn<Backend["fetchOlder"]>(async (_id, before) => ({ rows: [row(before - 1)] })),
    edit: vi.fn<Backend["edit"]>(async ({ body }) => row(1, { authorId: "ann", body, edited: true, rev: 1 })),
    remove: vi.fn<Backend["remove"]>(async () => row(1, { authorId: "ann", body: "", deleted: true, rev: 1 })),
    react: vi.fn<Backend["react"]>(async ({ emoji, on }) =>
      row(1, { rev: 1, ...(on && { reactions: [{ emoji, by: ["ann"] }] }) }),
    ),
    fetchThread: vi.fn<Backend["fetchThread"]>(async () => {
      throw new NoAccess();
    }),
    fetchWindow: vi.fn<Backend["fetchWindow"]>(async () => {
      throw new NoAccess();
    }),
    searchMessages: vi.fn<Backend["searchMessages"]>(async () => ({ hits: [], hasMore: false })),
    fetchActivity: vi.fn<Backend["fetchActivity"]>(async () => ({ items: [], hasMore: false })),
    markThreadRead: vi.fn<Backend["markThreadRead"]>(async () => {}),
    photos: null,
    fetchCardImages: vi.fn<Backend["fetchCardImages"]>(async () => []),
    fetchUnread: vi.fn<Backend["fetchUnread"]>(async () => []),
    markRead: vi.fn<Backend["markRead"]>(async () => {}),
    watch: vi.fn<Backend["watch"]>(() => ({ follow() {}, stop() {} })),
    watchPresence: vi.fn<Backend["watchPresence"]>(() => ({ follow() {}, stop() {} })),
    sendTyping: vi.fn<Backend["sendTyping"]>(),
    connect: vi.fn<Backend["connect"]>((_id, next) => {
      listen = next;
      return () => {};
    }),
    ...overrides,
  };
  const source = createChatSource(backend, home);
  const channel = source.channel("open");
  const stop = channel.subscribe(() => {});
  return { backend, source, channel, stop, hear: (event: BackendEvent) => listen(event) };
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
  const [stored, failed] = channel.getView().messages;
  expect(failed).toMatchObject({ body: "never mind", state: "failed" });
  channel.discard(failed!.key);
  expect(channel.getView().messages).toEqual([stored]);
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
  backend.fetchMessages.mockRejectedValueOnce(new NoAccess());
  hear({ type: "resync" });
  await flush();
  sending.resolve(row(2));
  await flush();
  expect(channel.getView()).toEqual({
    status: "no-access",
    messages: [],
    older: "none",
    unread: 0,
    newFrom: null,
    typing: [],
    connection: "connected",
  });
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
  hear({ type: "typing", userId: "ben" });
  hear({ type: "hint", seq: 5 });
  await flush();
  expect(channel.getView()).toMatchObject({ status: "no-access", typing: [], messages: [] });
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
  const rows = [row(1), row(2, { body: "bye" })];
  backend.fetchMessages.mockResolvedValueOnce({ rows, latestSeq: 2 });
  backend.fetchOlder.mockResolvedValue({ rows });
  channel.subscribe(() => {});
  await flush();
  expect(channel.getView().messages.map(({ body }) => body)).toEqual(["message 1", "bye"]);
});

it("offers to try again when older messages don't load", async () => {
  const { backend, channel } = open({ fetchMessages: vi.fn(async () => ({ rows: [row(3)], latestSeq: 3 })) });
  await flush();
  backend.fetchOlder.mockRejectedValueOnce(new Error("offline"));
  channel.loadOlder();
  await flush();
  expect(channel.getView()).toMatchObject({ older: "failed", status: "ready" });
  channel.loadOlder();
  await flush();
  expect(channel.getView().older).toBe("more");
  expect(channel.getView().messages.map(({ body }) => body)).toEqual(["message 2", "message 3"]);
});

it("ignores older messages that arrive after access is lost, or on a later visit", async () => {
  const late = [deferred<{ rows: Row[] }>(), deferred<{ rows: Row[] }>()];
  const { backend, channel, hear, stop } = open({
    fetchMessages: vi.fn(async () => ({ rows: [row(3)], latestSeq: 3 })),
  });
  await flush();
  backend.fetchOlder.mockImplementationOnce(() => late[0]!.promise).mockImplementationOnce(() => late[1]!.promise);
  channel.loadOlder();
  backend.fetchMessages.mockRejectedValueOnce(new NoAccess());
  hear({ type: "resync" });
  await flush();
  late[0]!.resolve({ rows: [row(2)] });
  await flush();
  expect(channel.getView()).toMatchObject({ status: "no-access", messages: [], older: "none" });

  hear({ type: "resync" });
  await flush();
  channel.loadOlder();
  stop();
  channel.subscribe(() => {});
  await flush();
  late[1]!.resolve({ rows: [row(2)] });
  await flush();
  expect(channel.getView()).toMatchObject({ older: "more", messages: [{ body: "message 3" }] });
});

it("reads a message again when someone changed it, and everything loaded after a reconnect", async () => {
  const { backend, channel, hear } = open({
    fetchMessages: vi.fn(async (_id: string, after: number | null) => ({
      rows: after === null ? [row(1), row(2), row(3)] : [],
      latestSeq: 3,
    })),
  });
  await flush();
  backend.fetchOlder.mockClear();
  backend.fetchOlder.mockResolvedValueOnce({ rows: [row(2, { body: "better", edited: true, rev: 1 })] });
  hear({ type: "change", seq: 2 });
  await flush();
  expect(backend.fetchOlder.mock.calls).toEqual([["open", 3, 2]]);
  expect(channel.getView().messages[1]).toMatchObject({ body: "better", edited: true });

  backend.fetchOlder.mockRejectedValueOnce(new Error("offline"));
  hear({ type: "resync" });
  await flush();
  backend.fetchOlder.mockResolvedValueOnce({
    rows: [row(1, { body: "", deleted: true, rev: 1 }), row(2), row(3)],
  });
  await vi.advanceTimersByTimeAsync(1000);
  expect(backend.fetchOlder.mock.lastCall).toEqual(["open", 4, 1]);
  // The answer's copy of the second message is older than the one on screen.
  expect(channel.getView().messages).toMatchObject([
    { deleted: true, body: "" },
    { body: "better" },
    { body: "message 3" },
  ]);
});

it("forgets a send without an answer once the message turns up", async () => {
  const { backend, channel, stop, hear } = open({ send: () => Promise.reject(new Error("no answer")) });
  await flush();
  channel.send("sent after all");
  await flush();
  const { key } = channel.getView().messages.at(-1)!;
  backend.fetchMessages.mockResolvedValueOnce({ rows: [row(2, { authorId: "ann", clientMsgId: key })], latestSeq: 2 });
  hear({ type: "hint", seq: 2 });
  await flush();
  expect(channel.getView().messages).toMatchObject([{ body: "message 1" }, { key, state: "sent" }]);
  // Closing the channel lets go of what was loaded. The failed copy must not come back in its place.
  stop();
  backend.fetchMessages.mockResolvedValueOnce({ rows: [row(1)], latestSeq: 1 });
  channel.subscribe(() => {});
  await flush();
  expect(channel.getView().messages.map(({ body }) => body)).toEqual(["message 1"]);
});

const HOME = {
  people: [],
  clubs: [
    {
      ...{ id: "run", name: "Run", description: "", crest: "run", colorPair: "towpath", role: "member" as const },
      ...{ memberIds: ["ann", "ben"], ownerId: "ben", adminIds: [], unjoined: [], directMessages: [] },
      channels: [
        {
          ...{ id: "open", name: "open", topic: "", isPrivate: false, isMain: true, createdBy: null },
          memberIds: ["ann", "ben"],
        },
      ],
    },
  ],
};

it("ignores a page that was on its way when they were taken out", async () => {
  const t = open({}, HOME);
  await flush();
  expect(t.channel.getView().messages).toHaveLength(1);
  let answer!: (page: Awaited<ReturnType<Backend["fetchMessages"]>>) => void;
  t.backend.fetchMessages.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)));
  t.hear({ type: "hint", seq: 2 });
  // The clubs say so first.
  t.backend.clubs.removeFromChannel.mockResolvedValue({ channelId: "open" });
  await t.source.clubs.removeFromChannel("open", "ann");
  expect(t.channel.getView()).toMatchObject({ status: "no-access", messages: [] });
  answer({ rows: [row(2)], latestSeq: 2 });
  t.hear({ type: "resync" });
  await flush();
  expect(t.channel.getView()).toMatchObject({ status: "no-access", messages: [] });
});

it.each(["send", "edit"] as const)("looks again when a refused %s is the first sign of lost access", async (what) => {
  const rows = [row(1, { authorId: "ann", clientMsgId: "mine" })];
  const fetchMessages = vi.fn<Backend["fetchMessages"]>(async () => ({ rows, latestSeq: 1 }));
  const t = open({ fetchMessages, send: () => Promise.reject(new NoAccess()) });
  t.backend.fetchOlder.mockResolvedValue({ rows });
  t.backend.edit.mockRejectedValue(new NoAccess());
  await flush();
  fetchMessages.mockRejectedValue(new NoAccess());
  if (what === "send") t.channel.send("hello?");
  else await t.channel.edit(t.channel.getView().messages[0]!.key, "changed");
  await flush();
  expect(t.channel.getView()).toMatchObject({ status: "no-access", messages: [] });
});

it("looks at the clubs again when a channel turns them away, in case the notice got lost", async () => {
  const t = open({}, HOME);
  await flush();
  t.backend.fetchMessages.mockRejectedValue(new NoAccess());
  t.hear({ type: "resync" });
  await flush();
  // `fetchHome` has nothing left for them.
  expect(t.source.clubs.getHome()).toEqual(NO_CLUBS);
});

describe("a direct message", () => {
  const withDirect = (personId: string | null): Home => ({
    ...HOME,
    clubs: [{ ...HOME.clubs[0]!, directMessages: [{ id: "dm", personId }] }],
  });

  it("isn't connected to once it's closed, and still shows what was said", async () => {
    const t = open({}, withDirect(null));
    const direct = t.source.channel("dm");
    direct.subscribe(() => {});
    await flush();
    expect(direct.getView().messages).toHaveLength(1);
    expect(t.backend.connect.mock.calls.map(([id]) => id)).toEqual(["open"]);
  });

  it("stops listening, and forgets who is typing, when the other one leaves while it's open", async () => {
    const t = open({}, withDirect("ben"));
    const stopped = vi.fn();
    let listen!: (event: BackendEvent) => void;
    t.backend.connect.mockImplementationOnce((_id, next) => ((listen = next), stopped));
    const direct = t.source.channel("dm");
    direct.subscribe(() => {});
    await flush();
    listen({ type: "typing", userId: "ben" });
    listen({ type: "connection", state: "reconnecting" });
    expect(direct.getView()).toMatchObject({ typing: ["ben"], connection: "reconnecting" });
    Object.assign(t.backend.clubs, { fetchHome: async () => withDirect(null) });
    await t.source.clubs.setRole("run", "ben", "member");
    await flush();
    expect(stopped).toHaveBeenCalledOnce();
    expect(direct.getView()).toMatchObject({ status: "ready", typing: [], connection: "connected" });
    expect(direct.getView().messages).toHaveLength(1);
  });

  it("loses everything when they leave the club, like a channel", async () => {
    const t = open({}, withDirect("ben"));
    const direct = t.source.channel("dm");
    direct.subscribe(() => {});
    await flush();
    expect(direct.getView().messages).toHaveLength(1);
    t.backend.clubs.removeFromClub.mockResolvedValue(undefined);
    await t.source.clubs.removeFromClub("run", "ann", false);
    expect(direct.getView()).toMatchObject({ status: "no-access", messages: [] });
  });
});

describe("writing to someone for the first time", () => {
  const withDirect = { ...HOME, clubs: [{ ...HOME.clubs[0]!, directMessages: [{ id: "dm", personId: "ben" }] }] };
  /** The server has `after` from the moment the first message is sent. */
  function write(after: Home, answer: () => Promise<{ channelId: string } | { refusal: "too-many-new-messages" }>) {
    const send = vi.fn<Backend["send"]>(async (m) =>
      row(9, { id: m.clientMsgId, authorId: "ann", body: m.body, clientMsgId: m.clientMsgId }),
    );
    const t = open({ send }, HOME);
    Object.assign(t.backend.clubs, { fetchHome: async () => after });
    t.backend.clubs.sendDirect.mockImplementation(answer);
    return { ...t, send, draft: t.source.draft("run", "ben") };
  }
  const texts = (messages: { body: string; state: string }[]) => messages.map(({ body, state }) => `${body}: ${state}`);

  it("moves what is unsent into the conversation, in order, even when the answer got lost", async () => {
    const { draft, send, backend } = write(withDirect, () => Promise.reject(new Error("lost")));
    draft.send("one");
    draft.send("two");
    const [first] = draft.getView().messages;
    expect(texts(draft.getView().messages)).toEqual(["one: sending", "two: sending"]);
    await flush();
    expect(backend.clubs.sendDirect).toHaveBeenCalledOnce();
    // The first goes again under its own ID, which the server stores only once.
    expect(send.mock.calls.map(([{ channelId, body }]) => [channelId, body])).toEqual([
      ["dm", "one"],
      ["dm", "two"],
    ]);
    expect(send.mock.calls[0]![0].clientMsgId).toBe(first!.key);
    expect(draft.getView().messages).toEqual([]);
  });

  it("keeps them when it didn't work, also while they look elsewhere, and sends the same one again", async () => {
    const { draft, source, backend } = write(HOME, async () => ({ refusal: "too-many-new-messages" }));
    draft.send("one");
    draft.send("two");
    await flush();
    const { messages, refusal } = source.draft("run", "ben").getView();
    expect([texts(messages), refusal]).toEqual([["one: failed", "two: failed"], "too-many-new-messages"]);
    draft.retry();
    await flush();
    const [before, after] = backend.clubs.sendDirect.mock.calls.map(([, { clientMsgId }]) => clientMsgId);
    expect(after).toBe(before);
    for (const { key } of messages) draft.discard(key);
    expect(draft.getView().messages).toEqual([]);
  });

  it("hands over what failed when the other one writes first", async () => {
    const { draft, source, backend, send } = write(HOME, () => Promise.reject(new Error("offline")));
    draft.send("one");
    await flush();
    Object.assign(backend.clubs, { fetchHome: async () => withDirect });
    await source.clubs.setRole("run", "ben", "member");
    const direct = source.channel("dm");
    expect(texts(direct.getView().messages)).toEqual(["one: failed"]);
    direct.retry(direct.getView().messages[0]!.key);
    await flush();
    expect(send).toHaveBeenCalledOnce();
  });

  it("goes with the club", async () => {
    const { draft, source, backend } = write(HOME, () => Promise.reject(new Error("offline")));
    draft.send("one");
    await flush();
    Object.assign(backend.clubs, { fetchHome: async () => NO_CLUBS });
    await source.clubs.setRole("run", "ben", "member");
    expect(source.draft("run", "ben").getView().messages).toEqual([]);
  });
});

describe("reacting", () => {
  const mine = [{ emoji: "🔥", by: ["ann"] }];
  const reactions = ({ channel }: ReturnType<typeof open>) => channel.getView().messages[0]!.reactions ?? [];

  it("takes it back when it didn't work", async () => {
    const page = open({ react: vi.fn<Backend["react"]>().mockRejectedValue(new Error("offline")) });
    await flush();
    const done = page.channel.react("m1", "🔥", true);
    expect(reactions(page)).toEqual(mine);
    expect(await done).toBe(false);
    expect(reactions(page)).toEqual([]);
  });

  it("asks once at a time, and only again when they changed their mind", async () => {
    const answers: (() => void)[] = [];
    const react = vi.fn<Backend["react"]>(
      ({ emoji, on }) =>
        new Promise((resolve) => {
          const answer = row(1, { rev: answers.length + 1, ...(on && { reactions: [{ emoji, by: ["ann"] }] }) });
          answers.push(() => resolve(answer));
        }),
    );
    const page = open({ react });
    await flush();
    const first = page.channel.react("m1", "🔥", true);
    void page.channel.react("m1", "🔥", false);
    void page.channel.react("m1", "🔥", true);
    answers[0]!();
    expect(await first).toBe(true);
    expect(react).toHaveBeenCalledTimes(1);

    const second = page.channel.react("m1", "🔥", false);
    void page.channel.react("m1", "🔥", true);
    void page.channel.react("m1", "🔥", false);
    void page.channel.react("m1", "🔥", true);
    expect(reactions(page)).toEqual(mine);
    answers[1]!();
    await flush();
    expect(react.mock.calls.map(([{ on }]) => on)).toEqual([true, false, true]);
    expect(reactions(page)).toEqual(mine);
    answers[2]!();
    expect(await second).toBe(true);
    expect(reactions(page)).toEqual(mine);
  });

  it("isn't lost from view when an older copy of the message arrives meanwhile", async () => {
    let answer: (row: Row) => void;
    const page = open({ react: vi.fn<Backend["react"]>(() => new Promise((resolve) => (answer = resolve))) });
    await flush();
    void page.channel.react("m1", "🔥", true);
    page.hear({ type: "resync" });
    await flush();
    expect(reactions(page)).toEqual(mine);
    answer!(row(1, { rev: 1, reactions: mine }));
    await flush();
    page.hear({ type: "resync" });
    await flush();
    expect(reactions(page)).toEqual(mine);
  });

  it("still sends the last press when the one before it failed", async () => {
    let fail = () => {};
    const react = vi
      .fn<Backend["react"]>(async () => row(1, { rev: 2 }))
      .mockImplementationOnce(() => new Promise((_, reject) => (fail = () => reject(new Error("offline")))));
    const page = open({ react });
    await flush();
    const done = page.channel.react("m1", "🔥", true);
    void page.channel.react("m1", "🔥", false);
    fail();
    expect(await done).toBe(true);
    expect(react.mock.calls.map(([{ on }]) => on)).toEqual([true, false]);
  });

  it("says so when someone else took the last place", async () => {
    const page = open({ react: vi.fn<Backend["react"]>(async () => row(1, { rev: 1 })) });
    await flush();
    expect(await page.channel.react("m1", "🔥", true)).toBe(false);
    expect(reactions(page)).toEqual([]);
  });

  it("keeps the last press when they leave the channel and come back meanwhile", async () => {
    const answers: (() => void)[] = [];
    const react = vi.fn<Backend["react"]>(
      ({ emoji, on }) =>
        new Promise((resolve) => {
          const answer = row(1, { rev: answers.length + 1, ...(on && { reactions: [{ emoji, by: ["ann"] }] }) });
          answers.push(() => resolve(answer));
        }),
    );
    const page = open({ react });
    await flush();
    void page.channel.react("m1", "🔥", true);
    page.stop();
    page.channel.subscribe(() => {});
    await flush();
    void page.channel.react("m1", "🔥", false);
    answers[0]!();
    await flush();
    answers[1]!();
    await flush();
    expect(react.mock.calls.map(([{ on }]) => on)).toEqual([true, false]);
    expect(reactions(page)).toEqual([]);
  });

  it("leaves nothing behind when access is lost", async () => {
    const page = open({ react: vi.fn<Backend["react"]>().mockRejectedValue(new NoAccess()) });
    await flush();
    page.backend.fetchMessages.mockRejectedValue(new NoAccess());
    expect(await page.channel.react("m1", "🔥", true)).toBe(false);
    await flush();
    expect(page.channel.getView()).toMatchObject({ status: "no-access", messages: [] });
  });
});

describe("an open thread", () => {
  const stub = (seq: number, rev = 0) => row(seq, { parentId: "m1", body: "", rev });
  const page = (seqs: number[], latestSeq: number) => ({
    parent: row(1),
    replies: seqs.map((seq) => row(seq, { parentId: "m1" })),
    hasEarlier: false,
    latestSeq,
    readSeq: null,
  });

  async function openThread() {
    const t = open();
    await flush();
    t.backend.fetchThread.mockResolvedValue(page([2], 2));
    const thread = t.source.thread("open", "m1");
    const leave = thread.subscribe(() => {});
    await flush();
    const arrives = async (...rows: Row[]) => {
      t.backend.fetchMessages.mockResolvedValueOnce({ rows, latestSeq: rows.at(-1)!.seq });
      t.hear({ type: "hint", seq: rows.at(-1)!.seq });
      await flush();
    };
    const seqs = () => thread.getView().messages.map(({ id }) => id);
    return { ...t, thread, leave, arrives, seqs };
  }

  it("asks once more when a reply arrives during a request, and not when the answer has it", async () => {
    const t = await openThread();
    let answer!: (page: Awaited<ReturnType<Backend["fetchThread"]>>) => void;
    const wait = () => t.backend.fetchThread.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)));
    t.backend.fetchThread.mockClear();
    wait();
    await t.arrives(stub(2), stub(3));
    await t.arrives(stub(4));
    expect(t.backend.fetchThread).toHaveBeenCalledTimes(1);
    t.backend.fetchThread.mockResolvedValue(page([2, 3, 4], 4));
    answer(page([2, 3], 3));
    await flush();
    expect(t.seqs()).toEqual(["m1", "m2", "m3", "m4"]);
    expect(t.backend.fetchThread).toHaveBeenCalledTimes(2);
    wait();
    await t.arrives(stub(5));
    await t.arrives(stub(6));
    answer(page([2, 3, 4, 5, 6], 6));
    await flush();
    expect(t.backend.fetchThread).toHaveBeenCalledTimes(3);
  });

  it("takes no notice of other messages", async () => {
    const t = await openThread();
    t.backend.fetchThread.mockClear();
    await t.arrives(stub(2), row(3));
    await t.arrives(row(4, { parentId: "m3", body: "" }));
    expect(t.backend.fetchThread).not.toHaveBeenCalled();
  });

  it("shows a reply that failed in its thread only, and sends the same one on retry", async () => {
    const t = await openThread();
    vi.mocked(t.backend.send).mockRejectedValueOnce(new Error("offline"));
    t.thread.send("hello");
    await flush();
    const failed = t.thread.getView().messages.at(-1)!;
    expect(failed).toMatchObject({ body: "hello", state: "failed" });
    expect(t.channel.getView().messages.map(({ body }) => body)).not.toContain("hello");
    vi.mocked(t.backend.send).mockImplementationOnce(async (m) =>
      row(3, { authorId: "ann", body: m.body, clientMsgId: m.clientMsgId, parentId: m.parentId }),
    );
    t.backend.fetchThread.mockClear();
    t.thread.retry(failed.key);
    await flush();
    expect(t.backend.send).toHaveBeenLastCalledWith(
      expect.objectContaining({ clientMsgId: failed.key, parentId: "m1" }),
    );
    expect(t.thread.getView().messages.at(-1)).toMatchObject({ key: failed.key, state: "sent", body: "hello" });
    // It is there already, so there is nothing to load.
    expect(t.backend.fetchThread).not.toHaveBeenCalled();
  });

  it("loads the thread again when a reply is confirmed before its first answer", async () => {
    const t = await openThread();
    const sending = deferred<Row>();
    vi.mocked(t.backend.send).mockImplementationOnce(() => sending.promise);
    t.thread.send("hello");
    const { key } = t.thread.getView().messages.at(-1)!;
    t.leave();
    let answer!: (page: Awaited<ReturnType<Backend["fetchThread"]>>) => void;
    t.backend.fetchThread.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)));
    t.thread.subscribe(() => {});
    const sent = row(3, { authorId: "ann", body: "hello", clientMsgId: key, parentId: "m1" });
    sending.resolve(sent);
    await flush();
    const now = page([2], 3);
    t.backend.fetchThread.mockResolvedValue({ ...now, replies: [...now.replies, sent] });
    answer(page([2], 2));
    await flush();
    expect(t.thread.getView().messages.at(-1)).toMatchObject({ body: "hello", state: "sent" });
  });

  it("asks again when a send is confirmed after the channel was closed and opened", async () => {
    const t = open();
    await flush();
    const sending = deferred<Row>();
    vi.mocked(t.backend.send).mockImplementationOnce(() => sending.promise);
    t.channel.send("slow");
    t.stop();
    t.channel.subscribe(() => {});
    await flush();
    t.backend.fetchMessages.mockClear();
    sending.resolve(row(2, { authorId: "ann", body: "slow" }));
    await flush();
    expect(t.backend.fetchMessages).toHaveBeenCalled();
  });

  it("keeps a sent reply when an older answer arrives after it", async () => {
    const t = await openThread();
    let answer!: (page: Awaited<ReturnType<Backend["fetchThread"]>>) => void;
    t.backend.fetchThread.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)));
    t.hear({ type: "resync" });
    vi.mocked(t.backend.send).mockImplementationOnce(async (m) =>
      row(3, { authorId: "ann", body: m.body, clientMsgId: m.clientMsgId, parentId: m.parentId }),
    );
    t.thread.send("hello");
    await flush();
    answer(page([2], 2));
    await flush();
    expect(t.seqs()).toEqual(["m1", "m2", "m3"]);
    expect(t.thread.getView().messages.at(-1)).toMatchObject({ body: "hello", state: "sent" });
  });

  it("shows typing where it happens, and tells the others where", async () => {
    const t = await openThread();
    t.hear({ type: "typing", userId: "ben", parentId: "m1" });
    t.hear({ type: "typing", userId: "cat" });
    t.hear({ type: "typing", userId: "dan", parentId: "m9" });
    expect(t.thread.getView().typing).toEqual(["ben"]);
    expect(t.channel.getView().typing).toEqual(["cat"]);
    await vi.advanceTimersByTimeAsync(4000);
    expect(t.thread.getView().typing).toEqual([]);
    t.thread.typed();
    t.thread.typed();
    t.channel.typed();
    expect(t.backend.sendTyping.mock.calls).toEqual([
      ["open", "m1"],
      ["open", undefined],
    ]);
  });

  it("doesn't miss a reply that arrives while access comes back", async () => {
    const t = await openThread();
    t.backend.fetchThread.mockRejectedValueOnce(new NoAccess());
    t.hear({ type: "resync" });
    await flush();
    expect(t.thread.getView()).toMatchObject({ status: "no-access", messages: [] });
    let answer!: (page: Awaited<ReturnType<Backend["fetchThread"]>>) => void;
    t.backend.fetchThread.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)));
    t.hear({ type: "resync" });
    await flush();
    await t.arrives(stub(2), stub(3));
    t.backend.fetchThread.mockResolvedValue(page([2, 3], 3));
    answer(page([2], 2));
    await flush();
    expect(t.seqs()).toEqual(["m1", "m2", "m3"]);
  });
});
