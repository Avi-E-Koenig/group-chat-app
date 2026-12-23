/**
 * What the server publishes after a commit (ADR 0007). It says that something changed, never what:
 * the client fetches the change from Postgres, where RLS decides whether it may see it.
 */
export type Hint = MessageHint | MeetupHint;
export type MessageHint = {
  /** A new message, or an earlier one that was edited, deleted or reacted to. */
  type: "message" | "changed";
  channelId: string;
  id: string;
  /** The message's position in its channel, counting from 1 without gaps (ADR 0003). */
  seq: number;
};
/** The channel's meet-up is a new one or has changed. `rev` goes up with every change. */
export type MeetupHint = { type: "meetup"; channelId: string; id: string; rev: number };

const isId = (value: unknown): value is string => typeof value === "string" && value.length > 0;
const isSeq = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value > 0;

/**
 * Reads a payload off the wire. Returns null for anything that isn't a hint, including types a newer
 * server might send, and copies only the known fields so stray content never travels further.
 */
export function parseHint(payload: unknown): Hint | null {
  if (typeof payload !== "object" || payload === null) return null;
  const { type, channelId, id, seq, rev } = payload as Record<string, unknown>;
  if (type === "meetup") {
    const isRev = typeof rev === "number" && Number.isSafeInteger(rev) && rev >= 0;
    return isId(channelId) && isId(id) && isRev ? { type, channelId, id, rev } : null;
  }
  if ((type !== "message" && type !== "changed") || !isId(channelId) || !isId(id) || !isSeq(seq)) return null;
  return { type, channelId, id, seq };
}

/**
 * Someone is typing in the thread of this message. Members send it, not the server. It has a name of its own, because
 * tabs from before there were threads take every "typing" for the channel.
 */
export const THREAD_TYPING = "typing-in-thread";
export function parseThreadTyping(payload: unknown): { parentId: string } | null {
  const parentId = typeof payload === "object" && payload !== null && "parentId" in payload ? payload.parentId : null;
  return isId(parentId) ? { parentId } : null;
}

/** Sent to one person's own channel when they have read something, so their other devices clear it too. */
export type ReadNotice = { type: "read"; channelId: string; seq: number };

export function parseReadNotice(payload: unknown): ReadNotice | null {
  if (typeof payload !== "object" || payload === null) return null;
  const { type, channelId, seq } = payload as Record<string, unknown>;
  if (type !== "read" || !isId(channelId) || !isSeq(seq)) return null;
  return { type, channelId, seq };
}

/**
 * The same for a thread. It has an event of its own: an extra field on the one above would make a tab that is still open
 * from before threads mark the whole channel as read.
 */
export type ThreadReadNotice = { type: "thread"; channelId: string; threadId: string; seq: number };

export function parseThreadReadNotice(payload: unknown): ThreadReadNotice | null {
  if (typeof payload !== "object" || payload === null) return null;
  const { type, channelId, threadId, seq } = payload as Record<string, unknown>;
  if (type !== "thread" || !isId(channelId) || !isId(threadId) || !isSeq(seq)) return null;
  return { type, channelId, threadId, seq };
}

/**
 * What may interrupt them has changed on one of their devices, and the others should look. It doesn't say what: two
 * changes can arrive in the wrong order, and the server knows which was last.
 */
export type SettingsNotice = { type: "settings" };

export function parseSettingsNotice(payload: unknown): SettingsNotice | null {
  const type = typeof payload === "object" && payload !== null && "type" in payload ? payload.type : null;
  return type === "settings" ? { type } : null;
}
