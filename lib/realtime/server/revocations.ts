import { sql } from "drizzle-orm";
import type { Database } from "../../db/client.ts";

/** As many as Ably takes in one request. */
const BATCH = 100;
/** Enough for several full clubs. The next run has the rest. */
const MAX_BATCHES = 10;

/** Says for each user whether it worked: null, or what went wrong. Throws when nothing did. */
export type Revoke = (userIds: string[]) => Promise<(string | null)[]>;

/**
 * Cuts the live connection of everyone waiting in the outbox. Safe to run from several places at once. A job that
 * fails is left for the next run, and doesn't hold up the others.
 */
export async function runRevocations(db: Database, revoke: Revoke): Promise<{ done: number; failed: number }> {
  let done = 0;
  const failed: string[] = [];
  for (let batch = 0; batch < MAX_BATCHES; batch++) {
    const outcome = await db.transaction(async (tx) => {
      const { rows: jobs } = (await tx.execute(
        sql`select id, profile_id from access.next_revocations(${sql.param(failed)}::text[], ${BATCH})`,
      )) as unknown as { rows: { id: string; profile_id: string }[] };
      if (jobs.length === 0) return "empty";
      const userIds = [...new Set(jobs.map(({ profile_id }) => profile_id))];
      let isDown = false;
      const errors = await revoke(userIds).catch((reason: unknown) => {
        isDown = true;
        return userIds.map(() => String(reason));
      });
      for (const job of jobs) {
        const error = errors[userIds.indexOf(job.profile_id)]?.slice(0, 500) ?? null;
        await tx.execute(sql`select access.finish_revocation(${job.id}, ${error})`);
        if (error === null) done++;
        else failed.push(job.id);
      }
      // Then the next batch would fail as well.
      return isDown ? "down" : "more";
    });
    if (outcome !== "more") break;
  }
  return { done, failed: failed.length };
}
