import { inspect } from "node:util";
import { Pool as NeonPool } from "@neondatabase/serverless";
import { sql } from "drizzle-orm";
import pg from "pg";
import { afterEach, expect, it, vi } from "vitest";
import { connect } from "./client.ts";
import { messages } from "./schema.ts";

afterEach(() => vi.restoreAllMocks());

const SECRET = 'my "secret" text';

const refusal = () =>
  Object.assign(new Error(`invalid input syntax for type uuid: "${SECRET}"`), {
    code: "22P02",
    detail: `Failing row contains (${SECRET}).`,
    where: `unnamed portal parameter $1 = '${SECRET}'`,
    table: "messages",
    constraint: "messages_body_check",
  });

// The tests with a database only use the first, and the live site only the second.
it.each([
  ["on this machine", pg.Pool, "postgres://app@127.0.0.1/none"],
  ["at Neon", NeonPool, "postgres://app:none@db.example/none"],
])("keeps the values of a failed query out of its error %s", async (_where, Pool, url) => {
  vi.spyOn(Pool.prototype, "query").mockImplementation(() => Promise.reject(refusal()));
  const { db, close } = connect(url);
  const failed = [
    db.execute(sql`select ${SECRET}`),
    db
      .select()
      .from(messages)
      .where(sql`body = ${SECRET}`),
    db.update(messages).set({ body: SECRET }),
  ];
  for (const query of failed) {
    const error: unknown = await query.then(
      () => null,
      (reason: unknown) => reason,
    );
    // The way Next.js and `console.error` print it.
    expect(inspect(error, { depth: null, showHidden: true })).not.toContain("secret");
    expect(error).toMatchObject({
      message: expect.stringContaining("$1"),
      cause: {
        message: "invalid input syntax for type uuid: …",
        code: "22P02",
        table: "messages",
        constraint: "messages_body_check",
      },
    });
  }
  await close();
});
