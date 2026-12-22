import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type BackendEvent, createChatSource } from "../chat-source.ts";
import { describeChatSource } from "../contract.ts";
import { createGuestBackend } from "./backend.ts";
import type { GuestData } from "./data.ts";
import type { Visibility } from "./script.ts";

const data = (script: GuestData["script"] = []): GuestData => ({
  now: "2026-11-05T18:15:00Z",
  viewerId: "guest",
  startClubId: "run",
  startChannelId: "open",
  people: [],
  online: ["ann"],
  clubs: [],
  messages: {
    open: [
      { id: "1", seq: 1, authorId: "ann", body: "one", createdAt: "2026-11-05T18:00:00Z" },
      { id: "2", seq: 2, authorId: "ben", body: "two", createdAt: "2026-11-05T18:10:00Z" },
    ],
    other: [],
  },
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
  const backend = createGuestBackend(data(), fakeTab().visibility);
  const listeners = new Set<(event: BackendEvent) => void>();
  const connect = backend.connect;
  backend.connect = (channelId, listen) => {
    listeners.add(listen);
    return connect(channelId, listen);
  };
  return {
    source: createChatSource(backend),
    channelId: "open",
    forbiddenId: "hidden",
    async otherPosts(body, { silently = false } = {}) {
      const row = await backend.send({ channelId: "open", clientMsgId: crypto.randomUUID(), body });
      if (!silently) for (const listen of listeners) listen({ type: "hint", seq: row.seq });
    },
    resync: () => listeners.forEach((listen) => listen({ type: "resync" })),
  };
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
    const channel = createChatSource(createGuestBackend(data(script), tab.visibility)).channel("open");
    const stop = channel.subscribe(() => {});
    await vi.advanceTimersByTimeAsync(0);
    return { channel, stop, tab };
  }

  it("moves every time so the conversation is minutes old", async () => {
    const { channel } = await open();
    expect(channel.getView().messages.map(({ createdAt }) => createdAt)).toEqual([
      "2027-01-10T09:45:00.000Z",
      "2027-01-10T09:55:00.000Z",
    ]);
  });

  it("shows someone arriving, typing, and their message", async () => {
    const { channel } = await open();
    expect(channel.getView().online).toEqual(["guest", "ann"]);
    await vi.advanceTimersByTimeAsync(3000);
    expect(channel.getView().online).toEqual(["nell", "guest", "ann"]);
    await vi.advanceTimersByTimeAsync(1000);
    expect(channel.getView().typing).toEqual(["gareth"]);
    await vi.advanceTimersByTimeAsync(5000);
    expect(channel.getView().typing).toEqual([]);
    expect(channel.getView().messages.at(-1)).toMatchObject({
      body: "See you there",
      createdAt: "2027-01-10T10:00:09.000Z",
    });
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
});
