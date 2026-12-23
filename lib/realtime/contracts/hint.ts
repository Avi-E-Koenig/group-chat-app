/**
 * What the server publishes after a commit (ADR 0007). It says that something changed, never what:
 * the client fetches the change from Postgres, where RLS decides whether it may see it.
 */
export type Hint = {
  /** A new message, or an earlier one that was edited, deleted or reacted to. */
  type: "message" | "changed";
  channelId: string;
  id: string;
  /** The message's position in its channel, counting from 1 without gaps (ADR 0003). */
  seq: number;
};

const isId = (value: unknown): value is string => typeof value === "string" && value.length > 0;
const isSeq = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value > 0;

/**
 * Reads a payload off the wire. Returns null for anything that isn't a hint, including types a newer
 * server might send, and copies only the known fields so stray content never travels further.
 */
export function parseHint(payload: unknown): Hint | null {
  if (typeof payload !== "object" || payload === null) return null;
  const { type, channelId, id, seq } = payload as Record<string, unknown>;
  if ((type !== "message" && type !== "changed") || !isId(channelId) || !isId(id) || !isSeq(seq)) return null;
  return { type, channelId, id, seq };
}

/** Sent to one person's own channel when they have read something, so their other devices clear it too. */
export type ReadNotice = { type: "read"; channelId: string; seq: number };

export function parseReadNotice(payload: unknown): ReadNotice | null {
  if (typeof payload !== "object" || payload === null) return null;
  const { type, channelId, seq } = payload as Record<string, unknown>;
  if (type !== "read" || !isId(channelId) || !isSeq(seq)) return null;
  return { type, channelId, seq };
}
