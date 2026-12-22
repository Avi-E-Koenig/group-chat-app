import "server-only";
import type { PgTransactionConfig } from "drizzle-orm/pg-core";
import { type Database, type Tx, connect } from "./client.ts";
import { runAs } from "./with-user.ts";

let database: Database | undefined;

function app(): Database {
  if (!database) {
    const url = process.env.APP_DATABASE_URL;
    if (!url) throw new Error("APP_DATABASE_URL is not set");
    database = connect(url).db;
  }
  return database;
}

/** The only way app code reaches the database. ESLint blocks importing the client directly. */
export function withUser<T>(userId: string, work: (tx: Tx) => Promise<T>, config?: PgTransactionConfig): Promise<T> {
  return runAs(app(), userId, work, config);
}
