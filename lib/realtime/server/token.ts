import { sql } from "drizzle-orm";
import type { Database } from "../../db/client.ts";
import { runAs } from "../../db/with-user.ts";
import { capabilityFor } from "../contracts/channels.ts";

/** Ably's longest lifetime for a token that can be revoked. */
const MAX_TTL_MS = 60 * 60 * 1000;

export type Mint<Token> = (params: {
  clientId: string;
  capability: ReturnType<typeof capabilityFor>;
  ttl: number;
}) => Promise<Token>;

/**
 * A live token for exactly what the user may see now, or null when their session is over. It is minted while the
 * rows it is based on are locked (ADR 0007), and never outlives the session: an expired session deletes nothing,
 * so nothing would revoke its token.
 */
export function issueToken<Token>(db: Database, session: { id: string; userId: string }, mint: Mint<Token>) {
  return runAs(db, session.userId, async (tx): Promise<Token | null> => {
    const { rows } = (await tx.execute(
      sql`select expires_at, conversation_ids from access.lock_live_access(${session.id})`,
    )) as unknown as { rows: { expires_at: Date | string; conversation_ids: string[] }[] };
    const access = rows[0];
    if (!access) return null;
    const ttl = Math.min(MAX_TTL_MS, new Date(access.expires_at).getTime() - Date.now());
    if (ttl <= 0) return null;
    return mint({ clientId: session.userId, capability: capabilityFor(session.userId, access.conversation_ids), ttl });
  });
}
