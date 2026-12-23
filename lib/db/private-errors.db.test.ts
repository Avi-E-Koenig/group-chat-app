import { inspect } from "node:util";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, expect, it } from "vitest";
import { sendMessage } from "./messages.ts";
import { createTestDb, newClientId, seedTestClubs, type TestDb } from "./testing.ts";
import { runAs } from "./with-user.ts";

let db: TestDb;
beforeAll(async () => {
  db = await createTestDb();
  await seedTestClubs(db.owner);
});
afterAll(() => db.drop());

const errorOf = (work: Promise<unknown>) =>
  work.then(
    () => null,
    (error: unknown) => error,
  );

it("says why a message wasn't stored, but not what it said", async () => {
  await db.owner.query("ALTER TABLE messages ADD CONSTRAINT broken CHECK (body NOT LIKE '%my secret%')");
  const message = { conversationId: "open", clientMsgId: newClientId(), body: "my secret text" };
  const error = await errorOf(runAs(db.app, "ann", (tx) => sendMessage(tx, message)));
  expect(error).toMatchObject({ cause: { code: "23514", table: "messages", constraint: "broken" } });
  expect(inspect(error, { depth: null, showHidden: true })).not.toContain("secret");
});

it("doesn't repeat a value Postgres quotes", async () => {
  const error = await errorOf(runAs(db.app, "ann", (tx) => tx.execute(sql`select ${"my secret text"}::text::tsquery`)));
  expect(error).toMatchObject({ cause: { code: "42601" } });
  expect(inspect(error, { depth: null, showHidden: true })).not.toContain("secret");
});
