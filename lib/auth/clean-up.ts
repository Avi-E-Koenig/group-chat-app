import { lt, sql } from "drizzle-orm";
import type { Database } from "../db/client.ts";
import { emailLog, rateLimit, session, verification } from "./schema.ts";

/** Deletes what no longer counts, as the privacy page says. Otherwise it would only go when something new comes in. */
export async function cleanUp(db: Database): Promise<void> {
  const aDayAgo = sql`now() - interval '1 day'`;
  await db.delete(emailLog).where(lt(emailLog.sentAt, aDayAgo));
  await db.delete(rateLimit).where(lt(rateLimit.lastRequest, sql`extract(epoch from ${aDayAgo}) * 1000`));
  await db.delete(verification).where(lt(verification.expiresAt, sql`now()`));
  await db.delete(session).where(lt(session.expiresAt, sql`now()`));
}
