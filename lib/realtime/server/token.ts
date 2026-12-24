import { sql } from "drizzle-orm";
import type { Database } from "../../db/client.ts";
import { runAs } from "../../db/with-user.ts";
import { limitsAt } from "../../domain/live-limit.ts";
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
 * so nothing would revoke its token. Nor does it outlive the month, because Ably counts people by month, and whoever is
 * still there in the next one has to be counted again. "full" when there is no room for another person.
 */
export async function issueToken<Token>(
  db: Database,
  session: { id: string; userId: string },
  mint: Mint<Token>,
  most = limitsAt(new Date()).live,
): Promise<Token | "full" | null> {
  const asked = Date.now();
  const { rows: claims } = (await runAs(db, session.userId, (tx) =>
    tx.execute(sql`select has_room, ms_left from access.claim_live(${session.id}, ${most})`),
  )) as unknown as { rows: { has_room: boolean; ms_left: string }[] };
  const claim = claims[0];
  if (!claim) return null;
  if (!claim.has_room) return "full";
  return runAs(db, session.userId, async (tx): Promise<Token | null> => {
    const began = Date.now();
    const { rows } = (await tx.execute(
      sql`select ms_left, club_ids, conversation_ids from access.lock_live_scope(${session.id})`,
    )) as unknown as { rows: { ms_left: string; club_ids: string[]; conversation_ids: string[] }[] };
    const access = rows[0];
    if (!access) return null;
    const ttl = Math.min(MAX_TTL_MS, Number(access.ms_left) - MINT_MARGIN_MS);
    if (ttl <= 0) return null;
    const leftOfMonth = Number(claim.ms_left) - (Date.now() - asked) - MINT_MARGIN_MS;
    // The browser asks again, and is then in the next one.
    if (leftOfMonth <= 0) throw new Error("The month is about to end");
    const capability = capabilityFor(session.userId, access.conversation_ids, access.club_ids);
    const token = await mint({ clientId: session.userId, capability, ttl: Math.min(ttl, leftOfMonth) });
    // It started later than we left room for, so it may last too long. Nobody gets it, and the browser asks again.
    if (Date.now() - began >= MINT_MARGIN_MS) throw new Error("Ably took too long");
    return token;
  });
}
