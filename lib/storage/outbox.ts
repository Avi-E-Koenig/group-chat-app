import type { Database } from "../db/client.ts";
import { finishStorageJobs, nextStorageJobs } from "../db/photos.ts";

const BATCH = 50;
/** The next run has the rest. */
const MAX_BATCHES = 10;

/**
 * Deletes the files waiting in the outbox. Safe to run from several places at once. One that fails is left for a later
 * run, and doesn't hold up the others.
 */
export async function runDeletions(
  db: Database,
  remove: (key: string) => Promise<void>,
): Promise<{ done: number; failed: number }> {
  let [done, failed] = [0, 0];
  for (let batch = 0; batch < MAX_BATCHES; batch++) {
    const jobs = await nextStorageJobs(db, BATCH);
    if (jobs.length === 0) break;
    const results = await Promise.allSettled(jobs.map(({ key }) => remove(key)));
    const gone = jobs.filter((_, i) => results[i]!.status === "fulfilled").map(({ id }) => id);
    if (gone.length > 0) await finishStorageJobs(db, gone, null);
    for (const [i, result] of results.entries()) {
      if (result.status === "rejected") await finishStorageJobs(db, [jobs[i]!.id], String(result.reason).slice(0, 500));
    }
    done += gone.length;
    failed += jobs.length - gone.length;
    // Then the storage is down, and the next batch would fail as well.
    if (gone.length === 0) break;
  }
  return { done, failed };
}
