import { sql } from "drizzle-orm";
import type { Database } from "../db/client.ts";
import { limitsAt } from "../domain/live-limit.ts";

/** Whether new accounts have to wait for next month, because every one of them soon counts as a person for Ably. */
export async function isFull(db: Pick<Database, "execute">): Promise<boolean> {
  const { rows } = (await db.execute(
    sql`select auth.live_users() >= ${limitsAt(new Date()).signUps} as is_full`,
  )) as unknown as {
    rows: { is_full: boolean }[];
  };
  return rows[0]!.is_full;
}
