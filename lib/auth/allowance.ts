import { lt, sql } from "drizzle-orm";
import type { Database } from "../db/client.ts";
import { EMAILS_PER_HOUR } from "./rules.ts";
import { emailLog } from "./schema.ts";

export type EmailKind = "finish-sign-up" | "already-signed-up" | "new-password";

/** The sender allows 300, shared with whatever else the domain sends. */
const PER_DAY = 200;
/** Less than the whole, so a flood of sign-ups can't keep people from getting back in. */
const SIGN_UPS_PER_DAY = 150;

/**
 * Counts an email before it is sent, and says whether it may be. A day is the last 24 hours. New passwords have an
 * hourly limit of their own: a stranger signing up with someone's address must not use it up.
 */
export function takeAllowance(db: Database, address: string, kind: EmailKind): Promise<boolean> {
  return db.transaction(async (tx) => {
    // One at a time, or several at once would all see room for one more.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('email_log'))`);
    // Nothing older counts, and there's no reason to keep people's addresses.
    await tx.delete(emailLog).where(lt(emailLog.sentAt, sql`now() - interval '1 day'`));
    const count = (condition = sql`true`) => sql<number>`(count(*) filter (where ${condition}))::int`;
    const [sent] = await tx
      .select({
        today: count(),
        signUpsToday: count(sql`${emailLog.kind} <> 'new-password'`),
        lately: count(
          sql`${emailLog.address} = ${address} and ${emailLog.sentAt} > now() - interval '1 hour'
            and (${emailLog.kind} = 'new-password') = ${kind === "new-password"}`,
        ),
      })
      .from(emailLog);
    const { today, signUpsToday, lately } = sent!;
    if (today >= PER_DAY || (kind !== "new-password" && signUpsToday >= SIGN_UPS_PER_DAY)) {
      console.error(`No email sent (${kind}): the limit for today is reached`);
      return false;
    }
    if (lately >= EMAILS_PER_HOUR) return false;
    await tx.insert(emailLog).values({ address, kind });
    return true;
  });
}
