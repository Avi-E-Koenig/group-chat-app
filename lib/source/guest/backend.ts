import {
  COUNT_LIMIT,
  firstPageStart,
  isOpen,
  MAX_BODY,
  MAX_PAGE,
  PAGE_SIZE,
  type Row,
  type Unread,
} from "../../domain/chat.ts";
import { wallTime } from "../../domain/meetup.ts";
import { setReaction } from "../../domain/reactions.ts";
import { type Backend, type BackendEvent, NoAccess, type WatchEvent } from "../chat-source.ts";
import type { Present, PresenceState } from "../presence.ts";
import { createGuestClubs } from "./clubs.ts";
import type { GuestData, ScriptEvent } from "./data.ts";
import { playScript, type Visibility } from "./script.ts";

/** The sample's meet-ups as far from now as they were from when it was written. To the minute, as a clock shows them. */
export function meetupsFromNow(data: GuestData): GuestData {
  const shift = Date.now() - Date.parse(data.now);
  const MINUTE = 60_000;
  const clubs = data.clubs.map((club) => ({
    ...club,
    channels: club.channels.map((channel) => {
      if (!isOpen(channel) || !channel.meetup) return channel;
      const at = Math.floor((Date.parse(channel.meetup.startsAt) + shift) / MINUTE) * MINUTE;
      const startsLocal = wallTime(at, channel.meetup.timeZone);
      return { ...channel, meetup: { ...channel.meetup, startsAt: new Date(at).toISOString(), startsLocal } };
    }),
  }));
  return { ...data, clubs };
}

type WatchIdle = (onChange: (isAway: boolean) => void) => () => void;

/** Everything lives in this closure: a reload starts over, and nothing reaches a server. */
export function createGuestBackend(data: GuestData, visibility: Visibility, watchIdle: WatchIdle): Backend {
  const shift = Date.now() - Date.parse(data.now);
  const messages = new Map(
    Object.entries(data.messages).map(([channelId, rows]) => [
      channelId,
      rows.map((row) => ({ ...row, createdAt: new Date(Date.parse(row.createdAt) + shift).toISOString() })),
    ]),
  );
  const connections = new Map<(event: BackendEvent) => void, string>();
  /** Newest first, so someone who just arrived is seen. */
  let present = new Map<string, PresenceState>([[data.viewerId, "online"], ...Object.entries(data.present)]);
  const presenceWatchers = new Set<() => void>();
  let started = false;
  const read = new Map(Object.entries(data.read));
  const watchers = new Set<(event: WatchEvent) => void>();

  function tell(event: BackendEvent, channelId?: string) {
    for (const [listen, openId] of connections) if (!channelId || channelId === openId) listen(event);
  }

  const guestClubs = createGuestClubs(data, {
    onNew: (channelId) => messages.set(channelId, []),
    onGone: (channelId) => messages.delete(channelId),
    onJoin: (channelId) => read.set(channelId, messages.get(channelId)?.length ?? 0),
    onSend: (message) => void send(message),
  });

  function rowsOf(channelId: string): Row[] {
    const rows = guestClubs.isIn(channelId) ? messages.get(channelId) : undefined;
    if (!rows) throw new NoAccess();
    return rows;
  }

  function store(channelId: string, message: Pick<Row, "id" | "authorId" | "body" | "clientMsgId">): Row {
    // Not `rowsOf`: people go on talking in a public channel the guest has left.
    const rows = messages.get(channelId);
    if (!rows) throw new NoAccess();
    const row = {
      ...message,
      seq: rows.length + 1,
      createdAt: new Date().toISOString(),
      edited: false,
      deleted: false,
      rev: 0,
    };
    rows.push(row);
    for (const listen of watchers) listen({ type: "changed" });
    return row;
  }

  function send({ channelId, clientMsgId, body }: { channelId: string; clientMsgId: string; body: string }): Row {
    const earlier = rowsOf(channelId).find((row) => row.clientMsgId === clientMsgId);
    if (guestClubs.isClosed(channelId)) throw new NoAccess();
    return earlier ?? store(channelId, { id: clientMsgId, authorId: data.viewerId, body, clientMsgId });
  }

  /** A new object each time, so a copy that was read earlier stays as it was. */
  function change(channelId: string, id: string, changes: Partial<Row>): Row {
    const row = rowsOf(channelId).find((row) => row.id === id && row.authorId === data.viewerId && !row.deleted);
    if (!row) throw new Error("Not theirs to change");
    return changes.body === row.body ? row : replace(channelId, row, changes);
  }

  function replace(channelId: string, row: Row, changes: Partial<Row>): Row {
    const next = { ...row, ...changes, rev: row.rev + 1 };
    messages.get(channelId)![row.seq - 1] = next;
    tell({ type: "change", seq: next.seq }, channelId);
    for (const listen of watchers) listen({ type: "changed" });
    return next;
  }

  /** Nothing happens when it is that way already, or the message has no room for another emoji. */
  function react(channelId: string, row: Row, emoji: string, personId: string, on: boolean): Row {
    const before = row.reactions ?? [];
    const reactions = setReaction(before, emoji, personId, on);
    const isSame = JSON.stringify(reactions) === JSON.stringify(before);
    return isSame ? row : replace(channelId, row, { reactions });
  }

  function unreadIn(channelId: string): Unread {
    const rows = rowsOf(channelId);
    const readSeq = read.get(channelId) ?? 0;
    const unread = rows.filter(({ seq, authorId, deleted }) => seq > readSeq && authorId !== data.viewerId && !deleted);
    const mentions = unread.filter(({ body }) => body.includes(`<@${data.viewerId}>`)).length;
    return { channelId, latestSeq: rows.length, readSeq, count: Math.min(unread.length, COUNT_LIMIT), mentions };
  }

  /** Stores first and then only hints, exactly like the server, so scripted and real messages take one path. */
  function play(event: ScriptEvent) {
    switch (event.type) {
      case "presence":
        present.delete(event.userId);
        if (event.presence !== "offline") present = new Map([[event.userId, event.presence], ...present]);
        for (const report of presenceWatchers) report();
        return;
      case "typing":
        return tell({ type: "typing", userId: event.userId, seconds: event.seconds }, event.channelId);
      case "message": {
        const { channelId, ...message } = event.message;
        if (!messages.has(channelId)) return;
        return tell({ type: "hint", seq: store(channelId, message).seq }, channelId);
      }
      case "reaction": {
        const { messageId, emoji, userId } = event;
        for (const [channelId, rows] of messages) {
          const row = rows.find(({ id, deleted }) => id === messageId && !deleted);
          if (row) react(channelId, row, emoji, userId, true);
        }
        return;
      }
      case "rsvp": {
        if (!guestClubs.answerAs(event.userId, event.meetupId, event.going)) return;
        for (const listen of watchers) listen({ type: "meetup" });
      }
    }
  }

  return {
    viewerId: data.viewerId,

    clubs: guestClubs,

    async fetchMessages(channelId, after) {
      const rows = rowsOf(channelId);
      if (after !== null) return { rows: rows.slice(after, after + PAGE_SIZE), latestSeq: rows.length };
      const unread = unreadIn(channelId);
      return { rows: rows.slice(firstPageStart(unread) - 1), latestSeq: rows.length, unread };
    },

    async fetchOlder(channelId, before, from) {
      const end = before - 1;
      const start = from === null ? end - PAGE_SIZE : Math.max(from - 1, end - MAX_PAGE);
      return { rows: rowsOf(channelId).slice(Math.max(0, start), end) };
    },

    fetchUnread: async () => [...messages.keys()].filter(guestClubs.isIn).map(unreadIn),

    async markRead(channelId, seq) {
      const { readSeq, latestSeq } = unreadIn(channelId);
      read.set(channelId, Math.max(readSeq, Math.min(seq, latestSeq)));
    },

    watch(listen) {
      watchers.add(listen);
      return { follow() {}, stop: () => watchers.delete(listen) };
    },

    send: async (message) => send(message),

    async edit({ channelId, id, body }) {
      if (!body || body.length > MAX_BODY) throw new RangeError("Too long, or empty");
      return change(channelId, id, { body, edited: true });
    },
    remove: async ({ channelId, id }) => change(channelId, id, { body: "", deleted: true, reactions: undefined }),
    async react({ channelId, id, emoji, on }) {
      const row = rowsOf(channelId).find((item) => item.id === id && !item.deleted);
      if (!row || guestClubs.isClosed(channelId)) throw new NoAccess();
      return react(channelId, row, emoji, data.viewerId, on);
    },

    connect(channelId, listen) {
      connections.set(listen, channelId);
      if (!started) {
        // Once per visit, and it carries on when the guest moves to another channel.
        started = true;
        playScript(data.script, play, visibility);
      }
      return () => connections.delete(listen);
    },

    watchPresence(listen: (clubId: string, present: Present) => void) {
      let shown: string | null = null;
      const report = () => shown !== null && listen(shown, new Map(present));
      presenceWatchers.add(report);
      const stopIdle = watchIdle((isAway) => {
        present.set(data.viewerId, isAway ? "away" : "online");
        report();
      });
      return {
        follow(_clubIds, clubId) {
          shown = clubId;
          report();
        },
        stop() {
          stopIdle();
          presenceWatchers.delete(report);
        },
      };
    },

    sendTyping() {},
  };
}
