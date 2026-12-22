/**
 * What the server publishes after a commit (ADR 0007). It says that something changed, never what:
 * the client fetches the change from Postgres, where RLS decides whether it may see it.
 */
export type Hint = {
  type: "message";
  channelId: string;
  id: string;
  /** The message's position in its channel, counting from 1 without gaps (ADR 0003). */
  seq: number;
};

const isId = (value: unknown): value is string => typeof value === "string" && value.length > 0;

/**
 * Reads a payload off the wire. Returns null for anything that isn't a hint, including types a newer
 * server might send, and copies only the known fields so stray content never travels further.
 */
export function parseHint(payload: unknown): Hint | null {
  if (typeof payload !== "object" || payload === null) return null;
  const { type, channelId, id, seq } = payload as Record<string, unknown>;
  if (type !== "message" || !isId(channelId) || !isId(id)) return null;
  if (typeof seq !== "number" || !Number.isSafeInteger(seq) || seq < 1) return null;
  return { type, channelId, id, seq };
}
