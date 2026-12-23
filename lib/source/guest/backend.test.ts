import { afterEach, beforeEach, describe, expect, it, vi, onTestFinished } from "vitest";
import type { OpenChannel } from "../../domain/chat.ts";
import { type BackendEvent, createChatSource, type WatchEvent } from "../chat-source.ts";
import { describeChatSource } from "../contract.ts";
import { createGuestBackend, meetupsFromNow } from "./backend.ts";
import type { GuestData, ScriptEvent } from "./data.ts";
import type { Visibility } from "./script.ts";

/** What each guest's script calls to make something happen. */
const players = vi.hoisted((): ((event: ScriptEvent) => void)[] => []);
vi.mock("./script.ts", async (load) => {
  const real = await load<typeof import("./script.ts")>();
  const playScript = (events: ScriptEvent[], play: (event: ScriptEvent) => void, visibility: Visibility) => {
    players.push(play);
    return real.playScript(events, play, visibility);
  };
  return { ...real, playScript };
});

const fresh = { edited: false, deleted: false, rev: 0 };
const data = (script: GuestData["script"] = []): GuestData => ({
  now: "2026-11-05T18:15:00Z",
  viewerId: "guest",
  startClubId: "run",
  startChannelId: "open",
  people: ["ann", "ben", "guest"].map((id) => ({ id, name: id, avatarSeed: id })),
  present: { ann: "online", ben: "away" },
  clubs: [
    {
      ...{ id: "run", name: "Run", description: "", crest: "run", colorPair: "towpath", role: "member" },
      ...{ memberIds: ["ann", "ben"], ownerId: "ann", adminIds: [], unjoined: [], directMessages: [] },
      channels: [
        {
          ...{ id: "open", name: "open", topic: "", isPrivate: false, isMain: true },
          createdBy: null,
          memberIds: ["ann"],
        },
        {
          ...{ id: "other", name: "other", topic: "", isPrivate: false, isMain: false },
          createdBy: null,
          memberIds: [],
        },
        { id: "hidden", isPrivate: true },
      ],
    },
  ],
  messages: {
    open: [
      { id: "1", seq: 1, authorId: "ann", body: "one", createdAt: "2026-11-05T18:00:00Z", ...fresh },
      { id: "2", seq: 2, authorId: "ben", body: "two", createdAt: "2026-11-05T18:10:00Z", ...fresh },
    ],
    other: [],
  },
  read: { open: 2, other: 0 },
  script,
});

function fakeTab(visible = true) {
  let listener = () => {};
  const visibility: Visibility = {
    isVisible: () => visible,
    onChange(next) {
      listener = next;
      return () => (listener = () => {});
    },
  };
  return { visibility, show: (next: boolean) => ((visible = next), listener()) };
}

describeChatSource("guest", async () => {
  const backend = createGuestBackend(data(), fakeTab().visibility, () => () => {});
  const listeners = new Set<(event: BackendEvent) => void>();
  const watchers = new Set<(event: WatchEvent) => void>();
  let deaf = false;
  const { download } = backend.photos!;
  // Nobody serves the sample photos here.
  backend.photos!.download = async (url) =>
    url.startsWith("/photos/") ? new Blob([url.includes("-preview") ? "preview" : "full"]) : download(url);
  const { connect, watch } = backend;
  backend.connect = (channelId, listen) => {
    listeners.add(listen);
    return connect(channelId, (event) => deaf || listen(event));
  };
  backend.watch = (listen) => {
    watchers.add(listen);
    return watch((event) => deaf || listen(event));
  };
  // The script is how other people speak, and it starts with the first channel that opens.
  backend.connect("open", () => {})();
  listeners.clear();
  const play = players.at(-1)!;
  /** In the order they were sent, as the database's are: a test sends several in a millisecond. */
  let sent = 0;
  const newId = () => `s${String(++sent).padStart(5, "0")}`;
  /** By their text. Remembered, because a page may no longer reach back to it, and has no text of replies. */
  const ids = new Map<string, string>();
  async function idOf(body: string) {
    if (!ids.has(body)) {
      const { rows } = await backend.fetchMessages("open", null);
      ids.set(body, rows.find((row) => row.body === body)!.id);
    }
    return ids.get(body)!;
  }
  return {
    source: createChatSource(backend, data()),
    channelId: "open",
    forbiddenId: "hidden",
    async otherPosts(body, { silently = false, photo } = {}) {
      deaf = silently;
      const photos = photo && [
        { id: "photo-1", type: "image/jpeg" as const, width: 1200, height: 800, description: photo },
      ];
      const message = { id: newId(), channelId: "open", authorId: "ann", body, ...(photos && { photos }) };
      play({ at: 0, type: "message", message });
      deaf = false;
    },
    async otherReplies(parent, body, { silently = false } = {}) {
      deaf = silently;
      const parentId = await idOf(parent);
      const message = { id: newId(), channelId: "open", authorId: "ann", body, parentId };
      ids.set(body, message.id);
      play({ at: 0, type: "message", message });
      deaf = false;
    },
    async readThreadElsewhere(parent) {
      const threadId = await idOf(parent);
      const { latestSeq: seq } = await backend.fetchMessages("open", null);
      await backend.markThreadRead("open", threadId, seq);
      for (const listen of watchers) listen({ type: "thread", channelId: "open", threadId, seq });
    },
    async otherReacts(body, emoji) {
      play({ at: 0, type: "reaction", messageId: await idOf(body), emoji, userId: "ann" });
    },
    // Nobody else plans one in the guest's own copy, so it is there from the start.
    otherPlans: null,
    // Nor has a guest another device.
    mutesElsewhere: null,
    async readElsewhere() {
      const { latestSeq: seq } = (await backend.fetchUnread()).find(({ channelId }) => channelId === "open")!;
      await backend.markRead("open", seq);
      for (const listen of watchers) listen({ type: "read", channelId: "open", seq });
    },
    resync() {
      for (const listen of listeners) listen({ type: "resync" });
      for (const listen of watchers) listen({ type: "changed" });
    },
  };
});

it("goes on with a search after leaving the channel in which the last page ended", async () => {
  const guest = data();
  const at = (minute: number) => new Date(Date.UTC(2026, 10, 5, 12, minute)).toISOString();
  const found = (channelId: string, minute: number) => ({
    ...{ id: `${channelId}-${minute}`, seq: minute, authorId: "ann", body: "found", createdAt: at(minute), ...fresh },
  });
  // The twentieth from the newest is in the other channel.
  guest.messages.open = Array.from({ length: 24 }, (_, i) => found("open", i < 5 ? i + 1 : i + 2));
  guest.messages.other = [found("other", 6)];
  const backend = createGuestBackend(guest, fakeTab().visibility, () => () => {});
  const first = await backend.searchMessages("run", "found", null);
  const last = first.hits.at(-1)!;
  expect(last.channelId).toBe("other");
  await backend.clubs.removeFromChannel("other", "guest");
  const next = await backend.searchMessages("run", "found", last.row);
  expect(next.hits.map(({ row }) => row.id)).toEqual([5, 4, 3, 2, 1].map((minute) => `open-${minute}`));
  expect(next.hasMore).toBe(false);
});

describe("the guest script", () => {
  const script: GuestData["script"] = [
    { at: 3, type: "presence", userId: "nell", presence: "online" },
    { at: 4, type: "typing", channelId: "open", userId: "gareth", seconds: 5 },
    { at: 9, type: "message", message: { id: "gs", channelId: "open", authorId: "gareth", body: "See you there" } },
  ];
  beforeEach(() => void vi.useFakeTimers({ now: new Date("2027-01-10T10:00:00Z") }));
  afterEach(() => void vi.useRealTimers());

  async function open(tab = fakeTab()) {
    const idle = {
      change: (() => {}) as (isAway: boolean) => void,
      watch: (listen: (isAway: boolean) => void) => ((idle.change = listen), () => {}),
    };
    const backend = createGuestBackend(data(script), tab.visibility, idle.watch);
    const source = createChatSource(backend, data());
    const channel = source.channel("open");
    const stop = channel.subscribe(() => {});
    source.presence.show("run");
    onTestFinished(source.presence.subscribe(() => {}));
    await vi.advanceTimersByTimeAsync(0);
    return {
      channel,
      stop,
      stopScript: backend.stopScript,
      tab,
      idle,
      present: () => [...source.presence.getPresent()],
    };
  }

  it("moves every time so the conversation is minutes old", async () => {
    const { channel } = await open();
    expect(channel.getView().messages.map(({ createdAt }) => createdAt)).toEqual([
      "2027-01-10T09:45:00.000Z",
      "2027-01-10T09:55:00.000Z",
    ]);
  });

  it("shows someone arriving, typing, and their message", async () => {
    const { channel, present } = await open();
    const before = [
      ["guest", "online"],
      ["ann", "online"],
      ["ben", "away"],
    ];
    expect(present()).toEqual(before);
    await vi.advanceTimersByTimeAsync(3000);
    expect(present()).toEqual([["nell", "online"], ...before]);
    await vi.advanceTimersByTimeAsync(1000);
    expect(channel.getView().typing).toEqual(["gareth"]);
    await vi.advanceTimersByTimeAsync(5000);
    expect(channel.getView().typing).toEqual([]);
    expect(channel.getView().messages.at(-1)).toMatchObject({
      body: "See you there",
      createdAt: "2027-01-10T10:00:09.000Z",
    });
  });

  it("shows the guest as away too", async () => {
    const { idle, present } = await open();
    idle.change(true);
    expect(present()[0]).toEqual(["guest", "away"]);
    idle.change(false);
    expect(present()[0]).toEqual(["guest", "online"]);
  });

  it("waits while the tab is hidden", async () => {
    const { channel, tab } = await open();
    await vi.advanceTimersByTimeAsync(8000);
    tab.show(false);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(channel.getView().messages).toHaveLength(2);
    tab.show(true);
    await vi.advanceTimersByTimeAsync(900);
    expect(channel.getView().messages).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(100);
    expect(channel.getView().messages).toHaveLength(3);
  });

  it("plays once, however often the channel is reopened", async () => {
    const { channel, stop } = await open();
    await vi.advanceTimersByTimeAsync(10_000);
    stop();
    channel.subscribe(() => {});
    await vi.advanceTimersByTimeAsync(60_000);
    expect(channel.getView().messages).toHaveLength(3);
  });

  it("stops for good when the guest leaves, and keeps what has happened", async () => {
    const { channel, stop, stopScript, tab, present } = await open();
    await vi.advanceTimersByTimeAsync(3500);
    stopScript();
    expect(vi.getTimerCount()).toBe(0);
    // Neither the tab nor the channel starts it again.
    tab.show(false);
    tab.show(true);
    stop();
    channel.subscribe(() => {});
    await vi.advanceTimersByTimeAsync(60_000);
    expect(present()[0]).toEqual(["nell", "online"]);
    expect(channel.getView().messages).toHaveLength(2);
  });

  it("doesn't start for a guest who has left already", async () => {
    const backend = createGuestBackend(data(script), fakeTab().visibility, () => () => {});
    backend.stopScript();
    backend.connect("open", () => {});
    expect(vi.getTimerCount()).toBe(0);
  });
});

it("moves the meet-ups along, so that one 45 minutes away still is", () => {
  vi.useFakeTimers({ now: new Date("2027-07-10T10:00:30Z") });
  const sample = data();
  const channel = sample.clubs[0]!.channels[0] as OpenChannel;
  channel.meetup = {
    ...{ id: "m", title: "Run", place: "Bridge", measure: "8 km", organizerId: "ann", goingIds: ["ann"], rev: 0 },
    ...{ startsLocal: "2026-11-05T19:00", timeZone: "Europe/London", startsAt: "2026-11-05T19:00:00Z" },
    canceledReason: null,
  };
  const moved = meetupsFromNow(sample).clubs[0]!.channels[0] as OpenChannel;
  vi.useRealTimers();
  // To the minute, and in summer time.
  expect(moved.meetup).toMatchObject({ startsAt: "2027-07-10T10:45:00.000Z", startsLocal: "2027-07-10T11:45" });
});

it("doesn't find photos by their descriptions, nor a message without text", async () => {
  const guest = data();
  const photos = [{ id: "photo-1", type: "image/jpeg" as const, width: 3, height: 2, description: "A bridge" }];
  guest.messages.open = [{ ...guest.messages.open![0]!, body: "", photos }];
  const backend = createGuestBackend(guest, fakeTab().visibility, () => () => {});
  expect(await backend.searchMessages("run", "bridge", null)).toEqual({ hits: [], hasMore: false });
});

it("keeps no photo of a message or a channel that is gone", async () => {
  const guest = createGuestBackend(
    data(),
    { isVisible: () => true, onChange: () => () => {} } as never,
    () => () => {},
  );
  const photos = guest.photos!;
  const channel = await guest.clubs.createChannel("run", { name: "mud", topic: "", isPrivate: false } as never);
  const { channelId } = channel as { channelId: string };
  const post = async (id: string, channelId: string) => {
    const file = new Blob(["x"], { type: "image/jpeg" });
    const photo = { key: id, type: "image/jpeg" as const, width: 1, height: 1, full: file, preview: file };
    await photos.upload(channelId, photo, { signal: new AbortController().signal, onProgress() {} });
    await guest.send({ channelId, clientMsgId: `m-${id}`, body: "", photos: [{ id }] });
  };
  await post("a", "open");
  await post("b", "open");
  await post("c", channelId);
  const held = async () => {
    const answer = (await photos.links(["a", "b", "c"], "full")) as { links: { id: string; url: string }[] };
    return answer.links.filter(({ url }) => url.startsWith("blob:")).map(({ id }) => id);
  };
  expect(await held()).toEqual(["a", "b", "c"]);
  await guest.remove({ channelId: "open", id: "m-a" });
  expect(await held()).toEqual(["b", "c"]);
  await guest.clubs.deleteChannel(channelId);
  expect(await held()).toEqual(["b"]);
});
