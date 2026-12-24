import { sql } from "drizzle-orm";
import type { Database } from "../db/client.ts";
import { limitsAt } from "../domain/live-limit.ts";
import { limitIsNear } from "./emails.ts";
import { limitWarning } from "./schema.ts";
import type { Send } from "./sender.ts";

/** Emails the owner once in a month that gets close to Ably's limit. Throws when it couldn't, and may then try again. */
export async function warnOwner(db: Database, send: Send, to: string): Promise<void> {
  const limits = limitsAt(new Date());
  await db.transaction(async (tx) => {
    const { rows } = (await tx.execute(sql`select auth.live_users() as people`)) as unknown as {
      rows: { people: number }[];
    };
    const { people } = rows[0]!;
    if (people < limits.warn) return;
    const month = sql`date_trunc('month', now() at time zone 'UTC')::date`;
    // A second run at the same time waits here, and then finds the row.
    const claimed = await tx.insert(limitWarning).values({ month }).onConflictDoNothing().returning();
    // Inside the transaction, so an email that fails takes the row with it.
    if (claimed.length > 0) await send(limitIsNear(to, people, limits));
  });
}
