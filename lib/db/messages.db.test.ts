import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { MAX_BODY, PAGE_SIZE } from "../domain/chat.ts";
import {
  deleteMessage,
  editMessage,
  markRead,
  NotAMember,
  readOlder,
  readPage,
  readUnread,
  sendMessage,
  SNAPSHOT,
} from "./messages.ts";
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
const readBefore = (user: string, conversationId: string, before: number, from: number | null = null) =>
  runAs(db.app, user, (tx) => readOlder(tx, conversationId, before, from), SNAPSHOT);
const mark = (user: string, conversationId: string, seq: number) =>
  runAs(db.app, user, (tx) => markRead(tx, conversationId, seq));
const unread = async (user: string) =>
  Object.fromEntries(
    (await runAs(db.app, user, (tx) => readUnread(tx))).map(({ channelId, count }) => [channelId, count]),
  );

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
    expect(rows).toMatchObject([{ id: results[0]!.id, authorId: "ann", body: "once", seq: 2 }, expect.anything()]);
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
    // Cat has read only the first message, so the page reaches back to it.
    expect((await read("cat", "open")).rows.at(0)?.seq).toBe(1);
    await mark("cat", "open", PAGE_SIZE + 20);
    const newest = await read("cat", "open");
    expect([newest.rows.at(0)?.seq, newest.rows.at(-1)?.seq, newest.latestSeq]).toEqual([21, 70, 70]);
    const next = await read("cat", "open", 5);
    expect([next.rows.at(0)?.seq, next.rows.at(-1)?.seq, next.latestSeq]).toEqual([6, 55, 70]);
    const older = await readBefore("cat", "open", 61);
    expect([older.rows.at(0)?.seq, older.rows.at(-1)?.seq]).toEqual([11, 60]);
    expect((await readBefore("cat", "open", 61, 5)).rows.map(({ seq }) => seq).slice(0, 2)).toEqual([5, 6]);
    expect((await readBefore("cat", "open", 11)).rows).toHaveLength(10);
    expect((await readBefore("cat", "open", 1)).rows).toEqual([]);
  });

  it.each(["secret", "dm", "unjoined", "films", "nowhere"])("refuses a non-member in %s", async (conversation) => {
    await expect(read("cat", conversation)).rejects.toBeInstanceOf(NotAMember);
    await expect(readBefore("cat", conversation, 9)).rejects.toBeInstanceOf(NotAMember);
  });
});

describe("read positions", () => {
  it("start at the newest message for someone who joins", async () => {
    await send("ann", "secret");
    await db.owner.query("INSERT INTO conversation_members (conversation_id, profile_id) VALUES ('secret', 'cat')");
    expect(await unread("cat")).toEqual({ open: 0, secret: 0 });
    await send("ann", "secret");
    expect(await unread("cat")).toEqual({ open: 0, secret: 1 });
  });

  it("count other people's messages only, without deleted ones, up to 100", async () => {
    await send("ann", "open");
    const gone = await send("ann", "open");
    await send("cat", "open");
    await runAs(db.app, "ann", (tx) => deleteMessage(tx, gone.id));
    expect(await unread("cat")).toEqual({ open: 1 });
    expect((await unread("ann")).open).toBe(1);
    await db.owner.query(`
      INSERT INTO messages (conversation_id, seq, author_id, client_msg_id, body)
        SELECT 'open', n, 'ann', uuidv7(), n::text FROM generate_series(5, 200) n;
      UPDATE conversations SET last_seq = 200 WHERE id = 'open'`);
    expect(await unread("cat")).toEqual({ open: 100 });
  });

  it("only move forward, and never past the newest message", async () => {
    for (let i = 0; i < 4; i++) await send("ann", "open");
    expect(await mark("cat", "open", 3)).toBe(3);
    expect(await mark("cat", "open", 2)).toBeNull();
    expect(await unread("cat")).toEqual({ open: 2 });
    expect(await mark("cat", "open", 999)).toBe(5);
    await Promise.all([5, 3, 4, 1].map((seq) => mark("ben", "open", seq)));
    expect((await unread("ben")).open).toBe(0);
  });

  it("belong to one person: reading doesn't touch anyone else's", async () => {
    await send("ann", "open");
    await mark("ben", "open", 2);
    expect([(await unread("ben")).open, (await unread("cat")).open]).toEqual([0, 1]);
  });

  it.each(["secret", "dm", "unjoined", "films", "nowhere"])("don't exist for a non-member in %s", async (id) => {
    expect(await mark("cat", id, 1)).toBeNull();
    expect(await unread("cat")).toEqual({ open: 0 });
  });

  it("end with the membership of the club", async () => {
    await send("ann", "dm");
    expect((await unread("ben")).dm).toBe(1);
    await db.owner.query("DELETE FROM club_members WHERE profile_id = 'ben'");
    expect(await unread("ben")).toEqual({});
    expect(await mark("ben", "dm", 2)).toBeNull();
  });
});

describe("mentions", () => {
  const notified = async (messageId: string) =>
    (
      await db.owner.query("SELECT recipient_id FROM notifications WHERE message_id = $1 ORDER BY 1", [messageId])
    ).rows.map(({ recipient_id }) => recipient_id);
  const mine = async (user: string) => {
    const query = sql`SELECT recipient_id, conversation_id FROM notifications ORDER BY id`;
    return ((await runAs(db.app, user, (tx) => tx.execute(query))) as unknown as { rows: object[] }).rows;
  };
  const mentions = async (user: string) => (await runAs(db.app, user, (tx) => readUnread(tx, "open")))[0]?.mentions;

  it("notify each person once, never the author, and only members of that channel", async () => {
    const { id } = await send("ann", "secret", "<@ben> <@ben> <@ann> <@cat> <@dan> <@nobody> <#open> @ben");
    expect(await notified(id)).toEqual(["ben"]);
  });

  it("skip a channel member who has left the club, and text that only looks like a mention", async () => {
    await db.owner.query("INSERT INTO conversation_members (conversation_id, profile_id) VALUES ('open', 'dan')");
    const { id } = await send("ann", "open", "<@dan> <@ben <@ ben> <@b'en> @ben");
    expect(await notified(id)).toEqual([]);
  });

  it("aren't repeated when the send is", async () => {
    const clientId = newClientId();
    const { id } = await send("ann", "open", "<@cat>", clientId);
    await send("ann", "open", "<@cat>", clientId);
    expect(await notified(id)).toEqual(["cat"]);
    expect(await mentions("cat")).toBe(1);
  });

  it("count until the channel is read", async () => {
    await send("ann", "open", "hi <@cat>");
    await send("ann", "open", "hi all");
    expect([await mentions("cat"), await mentions("ben")]).toEqual([1, 0]);
    await mark("cat", "open", 2);
    expect(await mentions("cat")).toBe(0);
    expect(await unread("cat")).toEqual({ open: 1 });
  });

  it("can be read only by the person they are for, while they are in the channel", async () => {
    await send("ann", "secret", "<@ben>");
    expect(await mine("ben")).toEqual([{ recipient_id: "ben", conversation_id: "secret" }]);
    expect(await mine("ann")).toEqual([]);
    await db.owner.query("DELETE FROM conversation_members WHERE conversation_id = 'secret' AND profile_id = 'ben'");
    expect(await mine("ben")).toEqual([]);
  });

  it.each([
    "INSERT INTO notifications (recipient_id, kind, conversation_id, message_id, seq) VALUES ('ben', 'mention', 'open', 'm_open', 1)",
    "SELECT access.notify_mentioned(id) FROM messages",
    "DELETE FROM notifications",
  ])("can't be forged or removed by the app: %s", async (query) => {
    await expect(runAs(db.app, "ann", (tx) => tx.execute(sql.raw(query)))).rejects.toMatchObject({
      cause: { code: "42501" },
    });
  });
});

describe("editing and deleting", () => {
  const edit = (user: string, id: string, body: string) => runAs(db.app, user, (tx) => editMessage(tx, id, body));
  const remove = (user: string, id: string) => runAs(db.app, user, (tx) => deleteMessage(tx, id));
  const stored = async (id: string) => (await db.owner.query("SELECT * FROM messages WHERE id = $1", [id])).rows[0];
  const notified = async (id: string) =>
    (
      await db.owner.query("SELECT recipient_id AS r FROM notifications WHERE message_id = $1 ORDER BY 1", [id])
    ).rows.map(({ r }) => r);

  it("changes the text, says so, and keeps its place", async () => {
    const { id, seq, createdAt } = await send("cat", "open", "frist");
    expect(await edit("cat", id, " first ")).toMatchObject({ id, seq, createdAt, body: "first", edited: true, rev: 1 });
    expect(await edit("cat", id, "first")).toMatchObject({ rev: 1 });
    expect((await read("ann", "open")).rows.at(-1)).toMatchObject({ body: "first", edited: true, deleted: false });
    await expect(edit("cat", id, "  ")).rejects.toBeInstanceOf(RangeError);
  });

  it("erases the text and the notifications, and leaves the place", async () => {
    const { id, seq } = await send("ann", "open", "hi <@cat>");
    await edit("ann", id, "secret for <@cat>");
    expect(await remove("ann", id)).toMatchObject({ id, seq, body: "", deleted: true, rev: 2 });
    expect(await remove("ann", id)).toMatchObject({ rev: 2 });
    expect(JSON.stringify(await stored(id))).not.toContain("secret");
    expect(await notified(id)).toEqual([]);
    expect(await unread("cat")).toEqual({ open: 0 });
    await expect(edit("ann", id, "back")).rejects.toBeInstanceOf(NotAMember);
    expect((await send("ann", "open", "next")).seq).toBe(seq + 1);
  });

  it("notifies only people who are newly mentioned, and forgets those who no longer are", async () => {
    const { id } = await send("ann", "open", "<@ben>");
    const before = (await db.owner.query("SELECT id FROM notifications WHERE recipient_id = 'ben'")).rows;
    await edit("ann", id, "<@ben> and <@cat>");
    expect(await notified(id)).toEqual(["ben", "cat"]);
    expect((await db.owner.query("SELECT id FROM notifications WHERE recipient_id = 'ben'")).rows).toEqual(before);
    await edit("ann", id, "only <@cat>");
    expect(await notified(id)).toEqual(["cat"]);
  });

  it("refuses anyone else, and the author once they have left", async () => {
    const { id } = await send("ben", "secret", "mine");
    for (const user of ["ann", "cat", "dan"]) {
      await expect(edit(user, id, "theirs")).rejects.toBeInstanceOf(NotAMember);
      // Ann owns the club and may delete it, which the tests for roles cover.
      if (user !== "ann") await expect(remove(user, id)).rejects.toBeInstanceOf(NotAMember);
    }
    await db.owner.query("DELETE FROM conversation_members WHERE conversation_id = 'secret' AND profile_id = 'ben'");
    await expect(edit("ben", id, "still mine")).rejects.toBeInstanceOf(NotAMember);
    await expect(remove("ben", id)).rejects.toBeInstanceOf(NotAMember);
    expect((await stored(id)).body).toBe("mine");
  });

  it("can only be done through the functions", async () => {
    for (const query of ["UPDATE messages SET body = 'x'", "DELETE FROM messages"]) {
      await expect(runAs(db.app, "ann", (tx) => tx.execute(sql.raw(query)))).rejects.toMatchObject({
        cause: { code: "42501" },
      });
    }
  });

  it("settles when an edit and a deletion arrive together", async () => {
    const { id } = await send("ann", "open", "one <@cat>");
    await Promise.allSettled([edit("ann", id, "two <@ben>"), remove("ann", id), edit("ann", id, "three <@cat>")]);
    expect(await stored(id)).toMatchObject({ body: "" });
    expect(await notified(id)).toEqual([]);
  });
});
