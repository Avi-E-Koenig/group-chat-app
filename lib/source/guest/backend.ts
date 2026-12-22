import {
  COUNT_LIMIT,
  firstPageStart,
  MAX_BODY,
  MAX_PAGE,
  PAGE_SIZE,
  type Row,
  type Unread,
} from "../../domain/chat.ts";
import { type Backend, type BackendEvent, NoAccess, type WatchEvent } from "../chat-source.ts";
import { MAX_CLUBS } from "../../domain/club.ts";
import type { GuestData, ScriptEvent } from "./data.ts";
import { playScript, type Visibility } from "./script.ts";

/** Everything lives in this closure: a reload starts over, and nothing reaches a server. */
export function createGuestBackend(data: GuestData, visibility: Visibility): Backend {
  const shift = Date.now() - Date.parse(data.now);
  const messages = new Map(
    Object.entries(data.messages).map(([channelId, rows]) => [
      channelId,
      rows.map((row) => ({ ...row, createdAt: new Date(Date.parse(row.createdAt) + shift).toISOString() })),
    ]),
  );
  const connections = new Map<(event: BackendEvent) => void, string>();
  // Newest first, so someone who just arrived is seen.
  let online = [data.viewerId, ...data.online.filter((id) => id !== data.viewerId)];
  let started = false;
  let clubs = data.clubs;
  const read = new Map(Object.entries(data.read));
  const watchers = new Set<(event: WatchEvent) => void>();

  function tell(event: BackendEvent, channelId?: string) {
    for (const [listen, openId] of connections) if (!channelId || channelId === openId) listen(event);
  }

  function rowsOf(channelId: string): Row[] {
    const rows = messages.get(channelId);
    if (!rows) throw new NoAccess();
    return rows;
  }

  function store(channelId: string, message: Pick<Row, "id" | "authorId" | "body" | "clientMsgId">): Row {
    const rows = rowsOf(channelId);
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

  /** A new object each time, so a copy that was read earlier stays as it was. */
  function change(channelId: string, id: string, changes: Partial<Row>): Row {
    const rows = rowsOf(channelId);
    const index = rows.findIndex((row) => row.id === id && row.authorId === data.viewerId && !row.deleted);
    const row = rows[index];
    if (!row) throw new Error("Not theirs to change");
    if (changes.body === row.body) return row;
    const next = { ...row, ...changes, rev: row.rev + 1 };
    rows[index] = next;
    tell({ type: "change", seq: next.seq }, channelId);
    for (const listen of watchers) listen({ type: "changed" });
    return next;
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
        online = online.filter((id) => id !== event.userId);
        if (event.presence === "online") online = [event.userId, ...online];
        return tell({ type: "online", ids: online });
      case "typing":
        return tell({ type: "typing", userId: event.userId, seconds: event.seconds }, event.channelId);
      case "message": {
        const { channelId, ...message } = event.message;
        return tell({ type: "hint", seq: store(channelId, message).seq }, channelId);
      }
    }
  }

  return {
    viewerId: data.viewerId,

    clubs: {
      fetchHome: async () => ({ clubs, people: data.people }),
      async create(details) {
        if (clubs.length >= MAX_CLUBS) return { refusal: "too-many-clubs" };
        const [clubId, channelId] = [crypto.randomUUID(), crypto.randomUUID()];
        const memberIds = [data.viewerId];
        messages.set(channelId, []);
        clubs = [
          ...clubs,
          {
            id: clubId,
            ...details,
            role: "owner",
            memberIds,
            channels: [{ id: channelId, isPrivate: false, name: "general", topic: "", memberIds }],
            unjoined: [],
          },
        ];
        return { clubId };
      },
      async edit(clubId, details) {
        if (clubs.find(({ id }) => id === clubId)?.role !== "owner") throw new NoAccess();
        clubs = clubs.map((club) => (club.id === clubId ? { ...club, ...details } : club));
      },
      /** Nobody else can come into a guest's own copy. */
      resetInvite: () => Promise.reject(new NoAccess()),
    },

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

    fetchUnread: async () => [...messages.keys()].map(unreadIn),

    async markRead(channelId, seq) {
      const { readSeq, latestSeq } = unreadIn(channelId);
      read.set(channelId, Math.max(readSeq, Math.min(seq, latestSeq)));
    },

    watch(listen) {
      watchers.add(listen);
      return { follow() {}, stop: () => watchers.delete(listen) };
    },

    async send({ channelId, clientMsgId, body }) {
      const earlier = rowsOf(channelId).find((row) => row.clientMsgId === clientMsgId);
      return earlier ?? store(channelId, { id: clientMsgId, authorId: data.viewerId, body, clientMsgId });
    },

    async edit({ channelId, id, body }) {
      if (!body || body.length > MAX_BODY) throw new RangeError("Too long, or empty");
      return change(channelId, id, { body, edited: true });
    },
    remove: async ({ channelId, id }) => change(channelId, id, { body: "", deleted: true }),

    connect(channelId, listen) {
      connections.set(listen, channelId);
      listen({ type: "online", ids: online });
      if (!started) {
        // Once per visit, and it carries on when the guest moves to another channel.
        started = true;
        playScript(data.script, play, visibility);
      }
      return () => connections.delete(listen);
    },

    sendTyping() {},
  };
}
