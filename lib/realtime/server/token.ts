import { sql } from "drizzle-orm";
import type { Database } from "../../db/client.ts";
import { runAs } from "../../db/with-user.ts";
import { capabilityFor } from "../contracts/channels.ts";

/** Ably's longest lifetime for a token that can be revoked. */
const MAX_TTL_MS = 60 * 60 * 1000;
/** The lifetime starts when Ably creates the token, so leave room for how long asking takes. */
const MINT_MARGIN_MS = 10_000;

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
      sql`select ms_left, club_ids, conversation_ids from access.lock_live_scope(${session.id})`,
    )) as unknown as { rows: { ms_left: string; club_ids: string[]; conversation_ids: string[] }[] };
    const access = rows[0];
    if (!access) return null;
    const ttl = Math.min(MAX_TTL_MS, Number(access.ms_left) - MINT_MARGIN_MS);
    if (ttl <= 0) return null;
    const capability = capabilityFor(session.userId, access.conversation_ids, access.club_ids);
    return mint({ clientId: session.userId, capability, ttl });
  });
}
