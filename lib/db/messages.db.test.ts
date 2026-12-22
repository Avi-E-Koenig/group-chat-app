import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { MAX_BODY, PAGE_SIZE } from "../domain/chat.ts";
import { NotAMember, readOlder, readPage, sendMessage, SNAPSHOT } from "./messages.ts";
import { type TestDb, createTestDb, newClientId, seedTestClubs } from "./testing.ts";
import { runAs } from "./with-user.ts";

let db: TestDb;
beforeAll(async () => {
  db = await createTestDb();
});
beforeEach(async () => {
  await db.owner.query("TRUNCATE profiles, clubs CASCADE");
  await seedTestClubs(db.owner);
});
afterAll(() => db.drop());

const send = (authorId: string, conversationId: string, body = "hi", clientMsgId = newClientId()) =>
  runAs(db.app, authorId, (tx) => sendMessage(tx, { conversationId, body, clientMsgId }));
const read = (user: string, conversationId: string, after: number | null = null) =>
  runAs(db.app, user, (tx) => readPage(tx, conversationId, after), SNAPSHOT);
const readBefore = (user: string, conversationId: string, before: number) =>
  runAs(db.app, user, (tx) => readOlder(tx, conversationId, before), SNAPSHOT);

describe("sendMessage", () => {
  it("numbers concurrent sends without gaps, in time order", async () => {
    await Promise.all(Array.from({ length: 30 }, (_, i) => send(["ann", "ben", "cat"][i % 3]!, "open")));
    const { rows } = await db.owner.query<{ seq: number; created_at: Date }>(
      "SELECT seq, created_at FROM messages WHERE conversation_id = 'open' ORDER BY seq",
    );
    expect(rows.map(({ seq }) => seq)).toEqual(Array.from({ length: 31 }, (_, i) => i + 1));
    const times = rows.map(({ created_at }) => created_at.getTime());
    expect(times).toEqual(times.toSorted((a, b) => a - b));
  });

  it("stores concurrent retries once and gives each the same row", async () => {
    const clientMsgId = newClientId();
    const results = await Promise.all(Array.from({ length: 10 }, () => send("ann", "open", "once", clientMsgId)));
    expect(new Set(results.map(({ id }) => id)).size).toBe(1);
    expect((await send("ben", "open")).seq).toBe(3);
    const { rows } = await read("cat", "open", 1);
    expect(rows).toEqual([{ ...results[0], authorId: "ann", body: "once", seq: 2 }, expect.anything()]);
  });

  it("keeps the same client id apart in two conversations", async () => {
    const clientMsgId = newClientId();
    const first = await send("ann", "open", "one", clientMsgId);
    expect((await send("ann", "secret", "two", clientMsgId)).id).not.toBe(first.id);
  });

  it("refuses a send that was waiting while its sender was removed", async () => {
    const removal = await db.owner.connect();
    try {
      await removal.query("BEGIN; SELECT FROM conversations WHERE id = 'secret' FOR UPDATE");
      const sending = send("ben", "secret").catch((error: unknown) => error);
      await expect
        .poll(async () => (await db.owner.query("SELECT FROM pg_locks WHERE NOT granted")).rowCount)
        .toBeGreaterThan(0);
      await removal.query("DELETE FROM club_members WHERE profile_id = 'ben'; COMMIT");
      expect(await sending).toBeInstanceOf(NotAMember);
    } finally {
      // Closes the connection, so a failure here can't leave the lock behind for the next test.
      removal.release(true);
    }
  });

  it("uses no seq for a send that fails", async () => {
    await expect(
      runAs(db.app, "ann", async (tx) => {
        await sendMessage(tx, { conversationId: "open", body: "x", clientMsgId: newClientId() });
        throw new Error("later failure");
      }),
    ).rejects.toThrow("later failure");
    expect((await send("ann", "open")).seq).toBe(2);
  });

  it.each(["secret", "dm", "unjoined", "films", "nowhere"])("refuses a non-member in %s", async (conversation) => {
    await expect(send("cat", conversation)).rejects.toBeInstanceOf(NotAMember);
  });

  it.each([
    ["blank", "  \n "],
    ["too long", "x".repeat(MAX_BODY + 1)],
  ])("refuses a %s message", async (_name, body) => {
    await expect(send("ann", "open", body)).rejects.toBeInstanceOf(RangeError);
  });
});

describe("readPage", () => {
  it("gives the newest page, then what follows a seq", async () => {
    await db.owner.query(`
      INSERT INTO messages (conversation_id, seq, author_id, client_msg_id, body)
        SELECT 'open', n, 'ann', uuidv7(), n::text FROM generate_series(2, ${PAGE_SIZE + 20}) n;
      UPDATE conversations SET last_seq = ${PAGE_SIZE + 20} WHERE id = 'open'`);
    const newest = await read("cat", "open");
    expect([newest.rows.at(0)?.seq, newest.rows.at(-1)?.seq, newest.latestSeq]).toEqual([21, 70, 70]);
    const next = await read("cat", "open", 5);
    expect([next.rows.at(0)?.seq, next.rows.at(-1)?.seq, next.latestSeq]).toEqual([6, 55, 70]);
    const older = await readBefore("cat", "open", 61);
    expect([older.rows.at(0)?.seq, older.rows.at(-1)?.seq]).toEqual([11, 60]);
    expect((await readBefore("cat", "open", 11)).rows).toHaveLength(10);
    expect((await readBefore("cat", "open", 1)).rows).toEqual([]);
  });

  it.each(["secret", "dm", "unjoined", "films", "nowhere"])("refuses a non-member in %s", async (conversation) => {
    await expect(read("cat", conversation)).rejects.toBeInstanceOf(NotAMember);
    await expect(readBefore("cat", conversation, 9)).rejects.toBeInstanceOf(NotAMember);
  });
});
