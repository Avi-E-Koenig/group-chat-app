import { PAGE_SIZE, type Row } from "../../domain/chat.ts";
import { type Backend, type BackendEvent, NoAccess } from "../chat-source.ts";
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
    const row = { ...message, seq: rows.length + 1, createdAt: new Date().toISOString() };
    rows.push(row);
    return row;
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

    async fetchMessages(channelId, after) {
      const rows = rowsOf(channelId);
      const page = after === null ? rows.slice(-PAGE_SIZE) : rows.slice(after, after + PAGE_SIZE);
      return { rows: page, latestSeq: rows.length };
    },

    async fetchOlder(channelId, before) {
      const end = before - 1;
      return { rows: rowsOf(channelId).slice(Math.max(0, end - PAGE_SIZE), end) };
    },

    async send({ channelId, clientMsgId, body }) {
      const earlier = rowsOf(channelId).find((row) => row.clientMsgId === clientMsgId);
      return earlier ?? store(channelId, { id: clientMsgId, authorId: data.viewerId, body, clientMsgId });
    },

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
