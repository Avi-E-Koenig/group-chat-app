import { DrizzleQueryError } from "drizzle-orm/errors";
import { PgPreparedQuery } from "drizzle-orm/pg-core";

type RunQuery = (this: unknown, text: string, params: unknown[], query: () => Promise<unknown>) => Promise<unknown>;

/**
 * Whatever isn't caught ends up in the host's log, and a failed query brings its values along: Drizzle adds the
 * parameters, and Postgres quotes them or the whole row. This keeps what explains the failure and drops the rest.
 */
function withoutValues(error: unknown): unknown {
  if (!(error instanceof DrizzleQueryError)) return error;
  return new DrizzleQueryError(error.query, [], error.cause && reasonOf(error.cause));
}

/** Not `detail`, `where` or `hint`, which can hold values. */
const KEPT = ["code", "table", "column", "constraint"];

function reasonOf(cause: Error): Error {
  // Postgres puts values in quotes. They can contain quotes themselves, so everything from the first to the last goes.
  const reason = new Error(cause.message.replace(/".*"/s, "…"));
  reason.name = cause.name;
  const kept = Object.entries(cause).filter(([key, value]) => KEPT.includes(key) && value !== undefined);
  return Object.assign(reason, Object.fromEntries(kept));
}

/**
 * Both drivers and every transaction run their queries through this method, and Drizzle has no setting for it. It isn't
 * in the types, so `private-errors.test.ts` notices when an upgrade changes it.
 */
const prepared = PgPreparedQuery.prototype as unknown as { queryWithCache: RunQuery };
const run = prepared.queryWithCache;
prepared.queryWithCache = async function (...args) {
  try {
    return await run.apply(this, args);
  } catch (error) {
    throw withoutValues(error);
  }
};
