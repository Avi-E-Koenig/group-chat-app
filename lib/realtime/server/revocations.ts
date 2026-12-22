import { sql } from "drizzle-orm";
import type { Database } from "../../db/client.ts";

const MAX_PER_RUN = 50;
/** Then Ably itself is probably down, and the next run can have the rest. */
const MAX_FAILURES = 3;

/** Cuts the live connection of everyone waiting in the outbox. Safe to run from several places at once. */
export async function runRevocations(
  db: Database,
  revoke: (userId: string) => Promise<void>,
): Promise<{ done: number; failed: number }> {
  let done = 0;
  const failed: string[] = [];
  while (done < MAX_PER_RUN && failed.length < MAX_FAILURES) {
    const more = await db.transaction(async (tx) => {
      const { rows } = (await tx.execute(
        sql`select id, profile_id from access.next_revocation(${sql.param(failed)}::text[])`,
      )) as unknown as { rows: { id: string; profile_id: string }[] };
      const job = rows[0];
      if (!job) return false;
      const error = await revoke(job.profile_id).then(
        () => null,
        (reason: unknown) => String(reason).slice(0, 500),
      );
      await tx.execute(sql`select access.finish_revocation(${job.id}, ${error})`);
      if (error === null) done++;
      else failed.push(job.id);
      return true;
    });
    if (!more) break;
  }
  return { done, failed: failed.length };
}
