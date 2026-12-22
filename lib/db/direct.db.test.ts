import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { issueToken } from "../realtime/server/token.ts";
import { addToChannel, deleteChannel, editChannel, removeFromChannel } from "./channels.ts";
import type { Tx } from "./client.ts";
import { deleteClub, joinClub, readClubs, removeFromClub } from "./clubs.ts";
import {
  deleteMessage,
  editMessage,
  markRead,
  NotAMember,
  readPage,
  readUnread,
  sendDirect,
  sendMessage,
} from "./messages.ts";
import { createTestDb, newClientId, seedTestClubs, type TestDb } from "./testing.ts";
import { runAs } from "./with-user.ts";

let db: TestDb;
beforeAll(async () => {
  db = await createTestDb();
});
beforeEach(async () => {
  await db.owner.query("TRUNCATE profiles, clubs, realtime_jobs CASCADE");
  // Ann owns the run club, Ben is an admin and Cat a member. `dm` is Ann's and Ben's. Dan is in another club.
  await seedTestClubs(db.owner);
  await db.owner.query("TRUNCATE realtime_jobs");
});
afterAll(() => db.drop());

const as = <T>(user: string, work: (tx: Tx) => Promise<T>) => runAs(db.app, user, work);
const query = async (text: string, values: unknown[] = []) => (await db.owner.query(text, values)).rows;
const write = (user: string, personId: string, { body = "hi", clientMsgId = newClientId(), clubId = "run" } = {}) =>
  as(user, (tx) => sendDirect(tx, { clubId, personId, clientMsgId, body }));
const start = async (user: string, personId: string, body?: string) => {
  const sent = await write(user, personId, { body });
  if ("refusal" in sent) throw new Error(sent.refusal);
  return sent;
};
const leave = (user: string) => as(user, (tx) => removeFromClub(tx, "run", user, false));
const comeBack = async (user: string) => {
  const [{ invite_code }] = await query("SELECT invite_code FROM clubs WHERE id = 'run'");
  await as(user, (tx) => joinClub(tx, invite_code));
};
const listOf = async (user: string) =>
  (await as(user, readClubs)).clubs.find(({ id }) => id === "run")?.directMessages ?? [];
const textsIn = async (user: string, id: string) =>
  (await as(user, (tx) => readPage(tx, id, null))).rows.map((r) => r.body);

describe("writing to someone", () => {
  it("starts a conversation that both have, with the message unread for the other", async () => {
    const { channelId, seq, tell } = await start("cat", "ben", "hello");
    expect(seq).toBe(1);
    expect(tell.toSorted()).toEqual(["ben", "cat"]);
    expect(await listOf("cat")).toEqual([{ id: channelId, personId: "ben" }]);
    expect((await listOf("ben"))[0]).toEqual({ id: channelId, personId: "cat" });
    expect(await textsIn("ben", channelId)).toEqual(["hello"]);
    const count = async (user: string) => (await as(user, (tx) => readUnread(tx, channelId)))[0]!.count;
    expect([await count("ben"), await count("cat")]).toEqual([1, 0]);
  });

  it("goes on in the same conversation, from either side", async () => {
    const { channelId } = await start("cat", "ben", "one");
    expect(await start("ben", "cat", "two")).toMatchObject({ channelId, seq: 2, tell: [] });
    expect(await textsIn("cat", channelId)).toEqual(["one", "two"]);
  });

  it("is a conversation per club for two people who share two", async () => {
    await query("INSERT INTO club_members (club_id, profile_id) VALUES ('film', 'ann'), ('film', 'ben')");
    const other = await write("ann", "ben", { clubId: "film" });
    expect(other).not.toMatchObject({ channelId: "dm" });
    expect(await start("ann", "ben")).toMatchObject({ channelId: "dm" });
  });

  it.each([
    ["yourself", "ann", "ann", "run"],
    ["someone in another club", "ann", "dan", "run"],
    ["someone who doesn't exist", "ann", "nobody", "run"],
    ["someone in a club you're not in", "dan", "ann", "run"],
    ["a club that doesn't exist", "ann", "ben", "nowhere"],
  ])("isn't possible to %s", async (_who, user, person, clubId) => {
    await expect(write(user, person, { clubId })).rejects.toThrow(NotAMember);
    expect(await query("SELECT FROM conversations WHERE kind = 'dm'")).toHaveLength(1);
  });

  it("isn't possible without a user", async () => {
    const { rows } = await db.raw.query("SELECT * FROM access.send_direct('run', 'ben', $1, 'x')", [newClientId()]);
    expect(rows).toEqual([]);
  });

  it("stores a message once, however often it is sent", async () => {
    const clientMsgId = newClientId();
    const [first, second] = [await write("cat", "ann", { clientMsgId }), await write("cat", "ann", { clientMsgId })];
    expect(second).toMatchObject({ channelId: "channelId" in first && first.channelId, tell: [] });
    expect(await query("SELECT FROM messages WHERE client_msg_id = $1", [clientMsgId])).toHaveLength(1);
  });

  it("doesn't take an ID that was used for somebody else", async () => {
    const clientMsgId = newClientId();
    await write("cat", "ben", { clientMsgId });
    await expect(write("cat", "ann", { clientMsgId })).rejects.toThrow(NotAMember);
  });

  it("makes one conversation when both write at the same moment", async () => {
    const sent = await Promise.all(
      Array.from({ length: 12 }, (_, n) => (n % 2 ? start("cat", "ben", `${n}`) : start("ben", "cat", `${n}`))),
    );
    expect(new Set(sent.map(({ channelId }) => channelId)).size).toBe(1);
    expect(await textsIn("cat", sent[0]!.channelId)).toHaveLength(12);
  });

  it("puts the latest conversation first", async () => {
    const { channelId } = await start("cat", "ann");
    expect((await listOf("ann")).map(({ id }) => id)).toEqual([channelId, "dm"]);
    await start("ben", "ann");
    expect((await listOf("ann")).map(({ id }) => id)).toEqual(["dm", channelId]);
  });
});

describe("limits", () => {
  const fill = (person: string, howMany: number) =>
    query(
      `WITH made AS (INSERT INTO conversations (club_id, kind, name) SELECT 'run', 'private', 'c' || n FROM generate_series(1, $2::int) n RETURNING id)
       INSERT INTO conversation_members (conversation_id, profile_id) SELECT id, $1 FROM made`,
      [person, howMany],
    );

  it("says why when one of the two is in too many", async () => {
    await fill("cat", 149); // and `open`
    expect(await write("cat", "ben")).toEqual({ refusal: "too-many-channels" });
    expect(await write("ben", "cat")).toEqual({ refusal: "person-has-too-many" });
    expect(await query("SELECT FROM conversations WHERE kind = 'dm'")).toHaveLength(1);
  });

  it("still allows writing where a conversation exists", async () => {
    await fill("ann", 147);
    expect(await write("ben", "ann")).toMatchObject({ channelId: "dm" });
  });

  it("doesn't count closed conversations", async () => {
    await fill("ann", 146); // and three channels and the DM with Ben: full
    expect(await write("cat", "ann")).toEqual({ refusal: "person-has-too-many" });
    await leave("ben");
    expect(await write("cat", "ann")).toHaveProperty("channelId");
  });

  it("stops one person after 20 new conversations a day, but not others from writing to them", async () => {
    await query(
      `INSERT INTO profiles (id, display_name, avatar_seed) SELECT 'p' || n, 'P', 'p' FROM generate_series(1, 21) n`,
    );
    await query(`INSERT INTO club_members (club_id, profile_id) SELECT 'run', 'p' || n FROM generate_series(1, 21) n`);
    for (let n = 1; n <= 20; n++) await start("cat", `p${n}`);
    expect(await write("cat", "p21")).toEqual({ refusal: "too-many-new-messages" });
    expect(await write("p21", "cat")).toHaveProperty("channelId");
    // Leaving and coming back doesn't start the count again.
    await leave("cat");
    await comeBack("cat");
    expect(await write("cat", "p21")).toEqual({ refusal: "too-many-new-messages" });
    await query("UPDATE conversations SET created_at = now() - interval '25 hours' WHERE kind = 'dm'");
    expect(await write("cat", "ann")).toHaveProperty("channelId");
  });
});

describe("who can see it", () => {
  it.each(["cat", "dan"])("nothing of it reaches %s", async (user) => {
    expect(await listOf(user)).toEqual([]);
    expect((await as(user, (tx) => readUnread(tx))).map(({ channelId }) => channelId)).not.toContain("dm");
    await expect(as(user, (tx) => readPage(tx, "dm", null))).rejects.toThrow(NotAMember);
    const send = { conversationId: "dm", clientMsgId: newClientId(), body: "x" };
    await expect(as(user, (tx) => sendMessage(tx, send))).rejects.toThrow(NotAMember);
    await expect(as(user, (tx) => deleteMessage(tx, "m_dm"))).rejects.toThrow(NotAMember);
    expect(await as(user, (tx) => markRead(tx, "dm", 1))).toBeNull();
  });

  it("answers an outsider at once while the two are writing, so waiting gives nothing away", async () => {
    const busy = await db.owner.connect();
    try {
      await busy.query("BEGIN");
      await busy.query("SELECT FROM clubs WHERE id = 'run' FOR UPDATE");
      await busy.query("SELECT FROM conversations WHERE id = 'dm' FOR UPDATE");
      const send = { conversationId: "dm", clientMsgId: newClientId(), body: "x" };
      await Promise.all([
        ...["cat", "dan"].map((user) => expect(as(user, (tx) => sendMessage(tx, send))).rejects.toThrow(NotAMember)),
        expect(as("cat", (tx) => addToChannel(tx, "dm", "cat"))).resolves.toBeNull(),
        expect(as("dan", (tx) => editChannel(tx, "open", { name: "x", topic: "" }))).resolves.toBeNull(),
      ]);
    } finally {
      await busy.query("ROLLBACK");
      busy.release();
    }
  });

  it("isn't a channel: nobody is added or taken out, and it can't be renamed or deleted", async () => {
    expect(await as("ann", (tx) => addToChannel(tx, "dm", "cat"))).toBeNull();
    expect(await as("ann", (tx) => removeFromChannel(tx, "dm", "ben"))).toBeNull();
    expect(await as("ann", (tx) => removeFromChannel(tx, "dm", "ann"))).toBeNull();
    expect(await as("ann", (tx) => editChannel(tx, "dm", { name: "x", topic: "" }))).toBeNull();
    expect(await as("ann", (tx) => deleteChannel(tx, "dm"))).toBeNull();
  });

  it("lets nobody delete the other's messages, not even the club's owner", async () => {
    const { id, channelId } = await start("cat", "ann", "mine");
    await expect(as("ann", (tx) => deleteMessage(tx, id))).rejects.toThrow(NotAMember);
    expect(await textsIn("ann", channelId)).toEqual(["mine"]);
    expect(await as("cat", (tx) => deleteMessage(tx, id))).toMatchObject({ deleted: true });
  });
});

describe("when one of them leaves the club", () => {
  it("can still be read by the other, who can only delete their own messages", async () => {
    const mine = await start("cat", "ben", "from cat");
    const theirs = await start("ben", "cat", "from ben");
    const { channelId } = mine;
    await leave("ben");
    expect(await listOf("cat")).toEqual([{ id: channelId, personId: null }]);
    expect(await textsIn("cat", channelId)).toEqual(["from cat", "from ben"]);
    const send = { conversationId: channelId, clientMsgId: newClientId(), body: "x" };
    await expect(as("cat", (tx) => sendMessage(tx, send))).rejects.toThrow(NotAMember);
    await expect(as("cat", (tx) => editMessage(tx, mine.id, "x"))).rejects.toThrow(NotAMember);
    await expect(as("cat", (tx) => deleteMessage(tx, theirs.id))).rejects.toThrow(NotAMember);
    expect(await as("cat", (tx) => deleteMessage(tx, mine.id))).toMatchObject({ deleted: true });
  });

  it("gives the one who left nothing, and doesn't come back with them", async () => {
    const { channelId } = await start("cat", "ben", "old");
    await leave("ben");
    await expect(as("ben", (tx) => readPage(tx, channelId, null))).rejects.toThrow();
    await comeBack("ben");
    expect(await listOf("ben")).toEqual([]);
    const again = await start("cat", "ben", "new");
    expect(again.channelId).not.toBe(channelId);
    expect(await textsIn("ben", again.channelId)).toEqual(["new"]);
    expect((await listOf("cat")).map(({ personId }) => personId)).toEqual(["ben", null]);
  });

  it("doesn't put a message that is sent again into a newer conversation", async () => {
    const old = { body: "old", clientMsgId: newClientId() };
    const { channelId } = (await write("cat", "ben", old)) as { channelId: string };
    await leave("ben");
    await comeBack("ben");
    expect(await write("cat", "ben", old)).toMatchObject({ channelId });
    expect(await listOf("ben")).toEqual([]);
    // Nor when the sender is the one who left.
    const theirs = { body: "theirs", clientMsgId: newClientId() };
    await write("ben", "cat", theirs);
    await leave("ben");
    await comeBack("ben");
    await expect(write("ben", "cat", theirs)).rejects.toThrow(NotAMember);
    expect(await listOf("ben")).toEqual([]);
  });

  it("is deleted once both have left, and with the club", async () => {
    await start("cat", "ben");
    await leave("ben");
    await leave("cat");
    expect(await query("SELECT id FROM conversations WHERE kind = 'dm'")).toEqual([{ id: "dm" }]);
    await as("ann", (tx) => deleteClub(tx, "run"));
    expect(await query("SELECT FROM conversations WHERE kind = 'dm'")).toEqual([]);
  });

  it("is no longer part of a new live token", async () => {
    await query(`INSERT INTO auth."user" (id, name, email) VALUES ('new', 'New', 'new@example.com')`);
    await query(
      `INSERT INTO auth.session (id, token, user_id, expires_at) VALUES ('s', 's', 'new', now() + interval '1 day')`,
    );
    await comeBack("new");
    const { channelId } = await start("new", "ben");
    const allowed = async () =>
      Object.keys((await issueToken(db.app, { id: "s", userId: "new" }, async (p) => p.capability))!);
    expect(await allowed()).toContain(`ch:${channelId}`);
    await leave("ben");
    expect(await allowed()).not.toContain(`ch:${channelId}`);
    await query(`DELETE FROM auth."user"`);
  });

  it("never leaves a message in a conversation that closed first", async () => {
    for (let round = 0; round < 8; round++) {
      const results = await Promise.allSettled([
        start("cat", "ben", "race"),
        leave("ben"),
        start("cat", "ben", "race 2"),
      ]);
      expect(results[1].status).toBe("fulfilled");
      for (const { personId } of await listOf("cat")) expect(personId).toBeNull();
      expect(await query("SELECT FROM conversation_members WHERE profile_id = 'ben'")).toEqual([]);
      await comeBack("ben");
    }
  });

  it("survives writing, leaving, joining and channels all at once", async () => {
    const [{ invite_code: code }] = await query("SELECT invite_code FROM clubs WHERE id = 'run'");
    const people = ["ann", "ben", "cat"];
    const jobs = Array.from({ length: 90 }, (_, n) => {
      const [user, person] = [people[n % 3]!, people[(n + 1 + (n % 2)) % 3]!];
      return [
        () => write(user, person),
        () => as(user, (tx) => addToChannel(tx, "open", person)),
        () => as(user, (tx) => removeFromClub(tx, "run", user, false)),
        () => as(user, (tx) => joinClub(tx, code)),
        () => as(user, (tx) => sendMessage(tx, { conversationId: "dm", clientMsgId: newClientId(), body: "x" })),
      ][n % 5]!();
    });
    const failures = (await Promise.allSettled(jobs)).filter((job) => job.status === "rejected");
    // Refusals are fine, and a deadlock isn't.
    for (const { reason } of failures) expect(reason).toBeInstanceOf(NotAMember);
  });
});
