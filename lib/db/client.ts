import { Pool as NeonPool } from "@neondatabase/serverless";
import { drizzle as drizzleNeon } from "drizzle-orm/neon-serverless";
import { drizzle as drizzlePg } from "drizzle-orm/node-postgres";
import type { PgDatabase, PgQueryResultHKT, PgTransaction } from "drizzle-orm/pg-core";
import type { ExtractTablesWithRelations } from "drizzle-orm";
import pg from "pg";
import "./private-errors.ts";
import * as schema from "./schema.ts";

type Schema = typeof schema;
export type Database = PgDatabase<PgQueryResultHKT, Schema>;
export type Tx = PgTransaction<PgQueryResultHKT, Schema, ExtractTablesWithRelations<Schema>>;

/** The pool replaces a connection that dies while idle, but without a listener the error would end the process. */
const onIdleError = (error: Error) => console.error("Idle database connection lost:", error.message);

export const isLocal = (url: string) => ["localhost", "127.0.0.1"].includes(new URL(url).hostname);

/** Neon's WebSocket driver, or plain TCP for a Postgres on this machine, which has no WebSocket proxy. */
export function connect(url: string): { db: Database; close: () => Promise<void> } {
  if (isLocal(url)) {
    const pool = new pg.Pool({ connectionString: url });
    pool.on("error", onIdleError);
    return { db: drizzlePg(pool, { schema }), close: () => pool.end() };
  }
  // Node 22 and later have a global WebSocket, which the driver picks up by itself.
  const pool = new NeonPool({ connectionString: url });
  pool.on("error", onIdleError);
  return { db: drizzleNeon(pool, { schema }), close: () => pool.end() };
}
