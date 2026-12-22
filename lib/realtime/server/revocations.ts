import { sql } from "drizzle-orm";
import type { Database } from "../../db/client.ts";

const MAX_PER_RUN = 50;

/**
 * Cuts the live connection of everyone waiting in the outbox. Safe to run from several places at once.
 * Stops at the first failure: if Ably is down, trying the rest won't help, and the next run picks them up.
 */
export async function runRevocations(
  db: Database,
  revoke: (userId: string) => Promise<void>,
): Promise<{ done: number; failed: boolean }> {
  for (let done = 0; done < MAX_PER_RUN; done++) {
    const outcome = await db.transaction(async (tx) => {
      const { rows } = (await tx.execute(sql`select id, profile_id from access.next_revocation()`)) as unknown as {
        rows: { id: string; profile_id: string }[];
      };
      const job = rows[0];
      if (!job) return "empty";
      const error = await revoke(job.profile_id).then(
        () => null,
        (reason: unknown) => String(reason).slice(0, 500),
      );
      await tx.execute(sql`select access.finish_revocation(${job.id}, ${error})`);
      return error === null ? "done" : "failed";
    });
    if (outcome !== "done") return { done, failed: outcome === "failed" };
  }
  return { done: MAX_PER_RUN, failed: false };
}
