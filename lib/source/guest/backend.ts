import { type Activity, ACTIVITY_PAGE } from "../../domain/activity.ts";
import {
  COUNT_LIMIT,
  isOpen,
  MAX_BODY,
  MAX_NEW_LOADED,
  MAX_PAGE,
  NEW_CONTEXT,
  PAGE_SIZE,
  pageStart,
  type Row,
  stubOf,
  type ThreadUnread,
  type Unread,
} from "../../domain/chat.ts";
import { wallTime } from "../../domain/meetup.ts";
import type { Photo, Version } from "../../domain/photo.ts";
import { setReaction } from "../../domain/reactions.ts";
import {
  fits,
  namedChannels,
  SEARCH_PAGE,
  type SearchFrom,
  searchWords,
  wantedIn,
  withoutOthers,
} from "../../domain/search.ts";
import { summarizeThreads } from "../../domain/threads.ts";
import { WINDOW_SIDE } from "../../domain/window.ts";
import { type Backend, type BackendEvent, NoAccess, type WatchEvent } from "../chat-source.ts";
import type { Present, PresenceState } from "../presence.ts";
import type { NewPhoto } from "../photos.ts";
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

/** `stopScript` is for when the guest leaves. What has happened by then stays, and the script doesn't start again. */
type GuestBackend = Backend & { stopScript: () => void };

/** Everything lives in this closure: a reload starts over, and nothing reaches a server. */
export function createGuestBackend(data: GuestData, visibility: Visibility, watchIdle: WatchIdle): GuestBackend {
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
  let stopScript: (() => void) | undefined;
  const read = new Map(Object.entries(data.read));
  /** The threads the guest is in, by the message they hang from, with how far they have read. */
  const threadRead = new Map<string, number>();
  /** What is in Activity, by message. It only says where to look, as in the database. */
  const told = new Map<string, { kind: "mention" | "reply"; channelId: string; createdAt: string }>();
  const watchers = new Set<(event: WatchEvent) => void>();
  /** The guest's own, which stay in this tab. */
  const ownPhotos = new Map<string, Photo & { channelId: string } & Pick<NewPhoto, Version>>();

  function tell(event: BackendEvent, channelId?: string) {
    for (const [listen, openId] of connections) if (!channelId || channelId === openId) listen(event);
  }

  const guestClubs = createGuestClubs(data, {
    onNew: (channelId) => messages.set(channelId, []),
    onGone(channelId) {
      forget(channelId);
      messages.delete(channelId);
      for (const [id, photo] of ownPhotos) if (photo.channelId === channelId) ownPhotos.delete(id);
    },
    onJoin(channelId) {
      // Coming back doesn't bring old marks back.
      forget(channelId);
      read.set(channelId, messages.get(channelId)?.length ?? 0);
    },
    onSend: (message) => void send(message),
  });

  function rowsOf(channelId: string): Row[] {
    const rows = guestClubs.isIn(channelId) ? messages.get(channelId) : undefined;
    if (!rows) throw new NoAccess();
    return rows;
  }

  function forget(channelId: string) {
    for (const { id } of messages.get(channelId) ?? []) {
      threadRead.delete(id);
      told.delete(id);
    }
  }

  /** As in the database: whoever is answered, answers or is mentioned is in the thread, from that reply on. */
  function joinThread(channelId: string, { parentId, authorId, body, seq }: Row) {
    if (!parentId || threadRead.has(parentId) || !guestClubs.isIn(channelId)) return;
    const isAnswered = messages.get(channelId)!.find(({ id }) => id === parentId)?.authorId === data.viewerId;
    if (isAnswered || authorId === data.viewerId || mentionsGuest(body)) threadRead.set(parentId, seq - 1);
  }
  const mentionsGuest = (body: string) => body.includes(`<@${data.viewerId}>`);

  /** As in the database: a mention says enough, and of a muted channel only those come through. */
  function tellGuest(channelId: string, { id, parentId, authorId, body, createdAt, deleted }: Row) {
    if (authorId === data.viewerId || deleted || !guestClubs.isIn(channelId)) return;
    const isReply = parentId !== undefined && threadRead.has(parentId) && !guestClubs.isMuted(channelId);
    const kind = mentionsGuest(body) ? "mention" : isReply ? "reply" : null;
    if (kind) told.set(id, { kind, channelId, createdAt });
  }
  for (const [channelId, rows] of messages) for (const row of rows) tellGuest(channelId, row);

  type NewMessage = Pick<Row, "id" | "authorId" | "body" | "clientMsgId" | "parentId" | "photos">;
  function store(channelId: string, message: NewMessage): Row {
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
    joinThread(channelId, row);
    tellGuest(channelId, row);
    for (const listen of watchers) listen({ type: "changed", onlyNew: true });
    return row;
  }

  function send({ channelId, clientMsgId, body, parentId, photos: chosen = [] }: Parameters<Backend["send"]>[0]): Row {
    const rows = rowsOf(channelId);
    if (guestClubs.isClosed(channelId)) throw new NoAccess();
    const earlier = rows.find((row) => row.clientMsgId === clientMsgId);
    if (earlier && earlier.parentId !== parentId) throw new NoAccess();
    if (parentId !== undefined) findThread(channelId, parentId);
    const photos = chosen.map(({ id, description }) => {
      const own = ownPhotos.get(id);
      if (own?.channelId !== channelId) throw new NoAccess();
      const { type, width, height } = own;
      return { id, type, width, height, ...(description && { description }) };
    });
    const written = { id: clientMsgId, authorId: data.viewerId, body, clientMsgId };
    const message = photos.length > 0 ? { ...written, photos } : written;
    return earlier ?? store(channelId, parentId === undefined ? message : { ...message, parentId });
  }

  function findThread(channelId: string, threadId: string) {
    const rows = rowsOf(channelId);
    const parent = rows.find(({ id, parentId }) => id === threadId && !parentId);
    const replies = rows.filter(({ parentId }) => parentId === threadId);
    if (!parent || guestClubs.isDirect(channelId) || (parent.deleted && replies.length === 0)) throw new NoAccess();
    return { parent, replies };
  }

  /** A new object each time, so a copy that was read earlier stays as it was. */
  function change(channelId: string, id: string, changes: Partial<Row>): Row {
    const row = rowsOf(channelId).find((row) => row.id === id && row.authorId === data.viewerId && !row.deleted);
    if (!row) throw new Error("Not theirs to change");
    return changes.body === row.body && !changes.deleted ? row : replace(channelId, row, changes);
  }

  function replace(channelId: string, row: Row, changes: Partial<Row>): Row {
    const next = { ...row, ...changes, rev: row.rev + 1 };
    messages.get(channelId)![row.seq - 1] = next;
    if (next.deleted) told.delete(row.id);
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
    const newIn = (threadId: string | undefined, after: number) => {
      const found = rows.filter(
        ({ seq, authorId, deleted, parentId }) =>
          seq > after && parentId === threadId && authorId !== data.viewerId && !deleted,
      );
      const mentions = found.filter(({ body }) => mentionsGuest(body)).length;
      const activity = found.filter(({ id }) => told.has(id)).length;
      return { latestSeq: found.at(-1)?.seq ?? 0, count: Math.min(found.length, COUNT_LIMIT), mentions, activity };
    };
    const threads = rows
      .flatMap(({ id }): ThreadUnread[] => {
        const readSeq = threadRead.get(id);
        return readSeq === undefined ? [] : [{ id, readSeq, ...newIn(id, readSeq) }];
      })
      .filter(({ count }) => count > 0)
      .toSorted((a, b) => b.latestSeq - a.latestSeq);
    const { count, mentions } = newIn(undefined, readSeq);
    const own = { channelId, readSeq, count, mentions, latestSeq: rows.length };
    return threads.length > 0 ? { ...own, threads } : own;
  }

  /** The seq of the last of the `count` channel messages before a seq, or 1 when there are fewer. */
  const seqBack = (rows: Row[], before: number, count: number) =>
    rows.filter(({ seq, parentId }) => seq < before && !parentId).at(-count)?.seq ?? 1;
  const asPage = (rows: Row[]) => rows.map((row) => (row.parentId ? stubOf(row) : row));

  /** Stores first and then only hints, exactly like the server, so scripted and real messages take one path. */
  function play(event: ScriptEvent) {
    switch (event.type) {
      case "presence":
        present.delete(event.userId);
        if (event.presence !== "offline") present = new Map([[event.userId, event.presence], ...present]);
        for (const report of presenceWatchers) report();
        return;
      case "typing": {
        const { userId, seconds, parentId } = event;
        return tell({ type: "typing", userId, seconds, ...(parentId && { parentId }) }, event.channelId);
      }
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

    photos: {
      async upload(channelId, { key: id, type, width, height, full, preview }) {
        ownPhotos.set(id, { id, channelId, type, width, height, full, preview });
        return { id, type, width, height };
      },
      async links(ids, version) {
        const links = ids.map((id) => {
          const own = ownPhotos.get(id);
          return { id, url: own ? URL.createObjectURL(own[version]) : samplePhoto(id, version) };
        });
        return { links };
      },
      async download(url) {
        const response = await fetch(url);
        if (url.startsWith("blob:")) URL.revokeObjectURL(url);
        if (!response.ok) throw new Error(`${url} answered ${response.status}`);
        return response.blob();
      },
    },

    clubs: guestClubs,

    async fetchMessages(channelId, after) {
      const rows = rowsOf(channelId);
      const latestSeq = rows.length;
      if (after !== null) return { rows: asPage(rows.slice(after, after + PAGE_SIZE)), latestSeq };
      const unread = unreadIn(channelId);
      const { readSeq, count } = unread;
      const starts = [seqBack(rows, latestSeq + 1, PAGE_SIZE)];
      const fresh = rows.filter(({ seq, parentId }) => seq > readSeq && !parentId).length;
      if (count > 0 && fresh <= MAX_NEW_LOADED) starts.push(seqBack(rows, readSeq + 1, NEW_CONTEXT));
      return { rows: asPage(rows.slice(pageStart(latestSeq, ...starts) - 1)), latestSeq, unread };
    },

    async fetchOlder(channelId, before, from) {
      const rows = rowsOf(channelId);
      const start = pageStart(before - 1, from ?? seqBack(rows, before, PAGE_SIZE));
      return { rows: asPage(rows.slice(start - 1, before - 1)) };
    },

    async fetchThread(channelId, threadId) {
      const { parent, replies } = findThread(channelId, threadId);
      return {
        parent,
        replies: replies.slice(-MAX_PAGE),
        hasEarlier: replies.length > MAX_PAGE,
        latestSeq: rowsOf(channelId).length,
        readSeq: threadRead.get(threadId) ?? null,
      };
    },

    async fetchWindow(channelId, threadId, at) {
      const all = rowsOf(channelId);
      if (threadId !== undefined && guestClubs.isDirect(channelId)) throw new NoAccess();
      const isParent = ({ id, parentId }: Row) => id === threadId && !parentId;
      const rows = all.filter((row) =>
        threadId === undefined ? !row.parentId : isParent(row) || row.parentId === threadId,
      );
      if (threadId !== undefined && !rows.some(isParent)) throw new NoAccess();
      let [start, end] = [0, rows.length];
      if ("around" in at) {
        const index = rows.findIndex(({ id, deleted }) => id === at.around && !deleted);
        if (index === -1) throw new NoAccess();
        [start, end] = [index - WINDOW_SIDE, index + WINDOW_SIDE + 1];
      } else if ("before" in at) {
        end = rows.filter(({ seq }) => seq < at.before).length;
        start = end - PAGE_SIZE;
      } else {
        const { after, upTo = Infinity } = at;
        start = rows.filter(({ seq }) => seq <= after).length;
        rows.length = rows.filter(({ seq }) => seq <= upTo).length;
        end = start + PAGE_SIZE;
      }
      const summaries = threadId === undefined ? summarizeThreads(all) : new Map();
      return {
        rows: rows.slice(Math.max(0, start), end).map((row) => ({ ...row, thread: summaries.get(row.id) })),
        hasOlder: start > 0,
        hasNewer: end < rows.length,
        latestSeq: all.length,
      };
    },

    async searchMessages(clubId, text, from) {
      const { clubs, people } = await guestClubs.fetchHome();
      const club = clubs.find(({ id }) => id === clubId);
      const words = searchWords(text);
      if (!words) throw new Error("Too much to search for");
      if (!club || words.length === 0) return { hits: [], hasMore: false };
      // Whoever has left has no name in here any more.
      const inClub = people.filter(({ id }) => id === data.viewerId || club.memberIds.includes(id));
      const wanted = wantedIn(words, inClub, namedChannels(club));
      const found = [...club.channels, ...club.directMessages]
        .map(({ id }) => id)
        .filter(guestClubs.isIn)
        .flatMap((channelId) => {
          const named = guestClubs.isClosed(channelId) ? withoutOthers(wanted, data.viewerId) : wanted;
          return rowsOf(channelId)
            .filter((row) => !row.deleted && fits(row.body, named) && (!from || newestFirst(from, row) < 0))
            .map((row) => ({ channelId, row }));
        })
        .toSorted((a, b) => newestFirst(a.row, b.row));
      return { hits: found.slice(0, SEARCH_PAGE), hasMore: found.length > SEARCH_PAGE };
    },

    async fetchActivity(from) {
      const found = [...told]
        .map(([id, item]) => ({ id, ...item }))
        .filter((item) => guestClubs.isIn(item.channelId) && (!from || newestFirst(from, item) < 0))
        .toSorted(newestFirst);
      const items = found.slice(0, ACTIVITY_PAGE).flatMap((item): Activity[] => {
        const row = rowsOf(item.channelId).find(({ id }) => id === item.id);
        return row ? [{ ...item, row }] : [];
      });
      return { items, hasMore: found.length > ACTIVITY_PAGE };
    },

    fetchUnread: async () => [...messages.keys()].filter(guestClubs.isIn).map(unreadIn),

    async markRead(channelId, seq) {
      const { readSeq, latestSeq } = unreadIn(channelId);
      read.set(channelId, Math.max(readSeq, Math.min(seq, latestSeq)));
    },

    async markThreadRead(channelId, threadId, seq) {
      const readSeq = threadRead.get(threadId);
      if (readSeq !== undefined) threadRead.set(threadId, Math.max(readSeq, Math.min(seq, rowsOf(channelId).length)));
    },

    watch(listen) {
      watchers.add(listen);
      return { follow() {}, stop: () => watchers.delete(listen) };
    },

    // Those of the sample are part of this site.
    fetchCardImages: async (ids) => ids.map((id) => ({ id, url: `/previews/${encodeURIComponent(id)}.jpg` })),
    send: async (message) => send(message),

    async edit({ channelId, id, body }) {
      const hasPhotos = rowsOf(channelId).some((row) => row.id === id && row.photos);
      if ((!body && !hasPhotos) || body.length > MAX_BODY) throw new RangeError("Too long, or empty");
      return change(channelId, id, { body, edited: true });
    },
    async remove({ channelId, id }) {
      const photos = rowsOf(channelId).find((row) => row.id === id)?.photos ?? [];
      const row = change(channelId, id, {
        body: "",
        deleted: true,
        reactions: undefined,
        photos: undefined,
        preview: undefined,
      });
      for (const photo of photos) ownPhotos.delete(photo.id);
      return row;
    },
    async react({ channelId, id, emoji, on }) {
      const row = rowsOf(channelId).find((item) => item.id === id && !item.deleted);
      if (!row || guestClubs.isClosed(channelId)) throw new NoAccess();
      return react(channelId, row, emoji, data.viewerId, on);
    },

    connect(channelId, listen) {
      connections.set(listen, channelId);
      // Once per visit, and it carries on when the guest moves to another channel.
      stopScript ??= playScript(data.script, play, visibility);
      return () => connections.delete(listen);
    },

    stopScript() {
      stopScript?.();
      stopScript = () => {};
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

/** The same order as the database's. The times are written in two ways, with and without milliseconds. */
const newestFirst = (a: SearchFrom, b: SearchFrom) =>
  Date.parse(b.createdAt) - Date.parse(a.createdAt) || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0);

/** Copies in `public/photos`. From Unsplash, it would learn of every visitor. */
export const samplePhoto = (id: string, version: Version) =>
  `/photos/${encodeURIComponent(id)}${version === "preview" ? "-preview" : ""}.jpg`;
