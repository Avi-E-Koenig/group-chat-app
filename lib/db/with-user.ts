import { sql } from "drizzle-orm";
import type { PgTransactionConfig } from "drizzle-orm/pg-core";
import type { Database, Tx } from "./client.ts";

/**
 * Runs `work` as one user. The setting is local to the transaction, so it is gone when the pooled connection
 * goes to the next request (ADR 0008).
 *
 * It protects against a forgotten filter, not against SQL injection: injected SQL could set another user. So
 * values only ever reach a query as parameters.
 */
export function runAs<T>(
  db: Database,
  userId: string,
  work: (tx: Tx) => Promise<T>,
  config?: PgTransactionConfig,
): Promise<T> {
  if (!userId) throw new Error("runAs needs a user");
  return db.transaction(async (tx) => {
    await tx.execute(sql`select set_config('app.user_id', ${userId}, true)`);
    return work(tx);
  }, config);
}
