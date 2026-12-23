import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const { createTestDb, reply, seedTestClubs } = await import("./testing.ts");
const { threadMembers } = await import("./schema.ts");
const { runAs } = await import("./with-user.ts");
const { deleteMessage, markRead, markThreadRead, NotAMember, readPage, readThread, readUnread, SNAPSHOT } =
  await import("./messages.ts");

let db: Awaited<ReturnType<typeof createTestDb>>;
beforeAll(async () => void (db = await createTestDb()));
afterAll(() => db.drop());
beforeEach(async () => {
  await db.owner.query("TRUNCATE clubs, profiles, realtime_jobs CASCADE");
  await seedTestClubs(db.owner);
});

const thread = (user: string, conversation: string, id: string) =>
  runAs(db.app, user, (tx) => readThread(tx, conversation, id), SNAPSHOT);
const read = (user: string, id: string, seq: number) => runAs(db.app, user, (tx) => markThreadRead(tx, id, seq));
const unread = async (user: string, conversation = "open") =>
  (await runAs(db.app, user, (tx) => readUnread(tx, conversation)))[0];
const insert = (id: string, conversation: string, seq: number, parent: string) =>
  db.owner.query(
    `INSERT INTO messages (id, conversation_id, seq, author_id, client_msg_id, body, parent_id)
       VALUES ($1, $2, $3, 'ann', uuidv7(), 'x', $4)`,
    [id, conversation, seq, parent],
  );

describe("a reply's parent", () => {
  it("is a message of the same conversation, and never the reply itself", async () => {
    await expect(insert("r", "open", 2, "m_secret")).rejects.toThrow("parent_in_same_conversation");
    await expect(insert("r", "open", 2, "nothing")).rejects.toThrow("parent_in_same_conversation");
    await expect(insert("r", "open", 2, "r")).rejects.toThrow("not_its_own_parent");
    await insert("r", "open", 2, "m_open");
  });

  it("goes with the whole channel, replies and all", async () => {
    await reply(db, "ben", "in open", "yes");
    await db.owner.query("DELETE FROM conversations WHERE id = 'open'");
    const { rows } = await db.owner.query("SELECT FROM thread_members");
    expect(rows).toHaveLength(0);
  });
});

describe("reading a thread", () => {
  it("shows it to members of the channel only, and gives everyone else the same answer", async () => {
    await reply(db, "ben", "in open", "yes");
    await reply(db, "ben", "in secret", "hush");
    expect((await thread("cat", "open", "m_open")).replies.map(({ body }) => body)).toEqual(["yes"]);
    expect((await thread("ann", "secret", "m_secret")).replies).toHaveLength(1);
    for (const [user, conversation, id] of [
      ["cat", "secret", "m_secret"],
      // Through a channel they are in.
      ["cat", "open", "m_secret"],
      ["dan", "open", "m_open"],
      ["cat", "open", "nothing"],
      ["ann", "dm", "m_dm"],
    ] as const)
      await expect(thread(user, conversation, id)).rejects.toBeInstanceOf(NotAMember);
  });

  it("ends when they leave the channel", async () => {
    await reply(db, "cat", "in open", "yes");
    await db.owner.query("DELETE FROM conversation_members WHERE conversation_id = 'open' AND profile_id = 'cat'");
    await expect(thread("cat", "open", "m_open")).rejects.toBeInstanceOf(NotAMember);
  });

  it("leaves the text of replies out of the channel's pages", async () => {
    await reply(db, "ben", "in open", "only in the thread");
    const { rows } = await runAs(db.app, "cat", (tx) => readPage(tx, "open", null), SNAPSHOT);
    expect(rows[1]).toMatchObject({ seq: 2, authorId: "ben", parentId: "m_open", body: "" });
    expect(JSON.stringify(rows)).not.toContain("only in the thread");
  });
});

describe("thread positions", () => {
  it("are for whoever is in the thread, from the reply that brought them in", async () => {
    await reply(db, "ben", "in open", "one");
    await reply(db, "ben", "in open", "two <@cat>");
    // Ann was answered, Ben wrote both, and Cat came in with the second one.
    expect((await unread("ann"))?.threads).toEqual([{ id: "m_open", latestSeq: 3, readSeq: 1, count: 2, mentions: 0 }]);
    expect((await unread("ben"))?.threads).toBeUndefined();
    expect((await unread("cat"))?.threads).toEqual([{ id: "m_open", latestSeq: 3, readSeq: 2, count: 1, mentions: 1 }]);
  });

  it("stay apart from the channel's, both ways", async () => {
    await reply(db, "ben", "in open", "hey <@ann>");
    expect(await unread("ann")).toMatchObject({ count: 0, mentions: 0, threads: [{ count: 1, mentions: 1 }] });
    await runAs(db.app, "ann", (tx) => markRead(tx, "open", 2));
    expect(await unread("ann")).toMatchObject({ readSeq: 2, threads: [{ count: 1, mentions: 1 }] });
    await db.owner.query("UPDATE conversation_members SET last_read_seq = 0");
    expect(await read("ann", "m_open", 2)).toEqual({ channelId: "open", seq: 2 });
    expect(await unread("ann")).toMatchObject({ readSeq: 0 });
    expect((await unread("ann"))?.threads).toBeUndefined();
  });

  it("only move forward, never past the newest message, and only one's own", async () => {
    await reply(db, "ben", "in open", "one");
    await reply(db, "ben", "in open", "two");
    expect(await read("ann", "m_open", 99)).toEqual({ channelId: "open", seq: 3 });
    expect(await read("ann", "m_open", 2)).toBeNull();
    expect(await read("cat", "m_open", 3)).toBeNull();
    expect(await read("dan", "m_open", 3)).toBeNull();
    const { rows } = await db.owner.query("SELECT profile_id, last_read_seq FROM thread_members ORDER BY 1");
    expect(rows).toEqual([
      { profile_id: "ann", last_read_seq: 3 },
      { profile_id: "ben", last_read_seq: 1 },
    ]);
  });

  it("can be seen by nobody else, and set by nobody directly", async () => {
    await reply(db, "ben", "in open", "one <@cat>");
    const visible = async (user: string) => {
      const rows = await runAs(db.app, user, (tx) => tx.select().from(threadMembers));
      return rows.map(({ profileId }) => profileId);
    };
    for (const user of ["ann", "ben", "cat"]) expect(await visible(user)).toEqual([user]);
    expect(await visible("dan")).toEqual([]);
    for (const statement of ["UPDATE thread_members SET last_read_seq = 9", "DELETE FROM thread_members"])
      await expect(runAs(db.app, "ann", (tx) => tx.execute(statement))).rejects.toThrow();
    expect((await db.raw.query("SELECT FROM thread_members")).rows).toHaveLength(0);
    await expect(db.raw.query("SELECT * FROM access.mark_thread_read('m_open', 9)")).resolves.toMatchObject({
      rows: [],
    });
  });

  it("don't come back with someone who left and joined again", async () => {
    await reply(db, "ben", "in open", "one <@cat>");
    await db.owner.query("DELETE FROM conversation_members WHERE conversation_id = 'open' AND profile_id = 'cat'");
    await db.owner.query("INSERT INTO conversation_members (conversation_id, profile_id) VALUES ('open', 'cat')");
    expect((await unread("cat"))?.threads).toBeUndefined();
    expect((await unread("ann"))?.threads).toHaveLength(1);
  });

  it("don't count a reply that was deleted", async () => {
    const seq = await reply(db, "ben", "in open", "oops <@ann>");
    const { rows } = await db.owner.query("SELECT id FROM messages WHERE conversation_id = 'open' AND seq = $1", [seq]);
    await runAs(db.app, "ben", (tx) => deleteMessage(tx, rows[0].id));
    expect((await unread("ann"))?.threads).toBeUndefined();
    expect((await thread("ann", "open", "m_open")).replies).toMatchObject([{ deleted: true, body: "" }]);
  });
});
