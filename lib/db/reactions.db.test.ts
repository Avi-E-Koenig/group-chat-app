import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { EMOJI_GROUPS } from "../domain/emoji.ts";
import { MAX_EMOJI } from "../domain/reactions.ts";
import { removeFromChannel } from "./channels.ts";
import { removeFromClub } from "./clubs.ts";
import {
  deleteMessage,
  editMessage,
  NotAMember,
  reactToMessage,
  readOlder,
  readPage,
  sendMessage,
  SNAPSHOT,
} from "./messages.ts";
import { messageReactions } from "./schema.ts";
import { createTestDb, newClientId, seedTestClubs, type TestDb } from "./testing.ts";
import { runAs } from "./with-user.ts";

let db: TestDb;
beforeAll(async () => {
  db = await createTestDb();
});
beforeEach(async () => {
  await db.owner.query("TRUNCATE profiles, clubs, realtime_jobs CASCADE");
  // Ann, Ben and Cat are in `open`, Ann and Ben in `secret` and in `dm`. Dan is in another club.
  await seedTestClubs(db.owner);
});
afterAll(() => db.drop());

const react = (user: string, id: string, emoji = "👍", on = true) =>
  runAs(db.app, user, (tx) => reactToMessage(tx, id, emoji, on));
const stored = async () => (await db.owner.query("SELECT message_id, emoji, profile_id FROM message_reactions")).rows;
const all = EMOJI_GROUPS.flatMap(({ emoji }) => emoji.map((item) => item.emoji));

it("shows everyone's reactions in the order they came, in every answer about the message", async () => {
  await react("cat", "m_open", "🔥");
  await react("ann", "m_open", "👍");
  const last = await react("ben", "m_open", "🔥");
  const reactions = [
    { emoji: "🔥", by: ["cat", "ben"] },
    { emoji: "👍", by: ["ann"] },
  ];
  // Newer than the copies before it, but not edited.
  expect(last).toMatchObject({ channelId: "open", rev: 3, edited: false, reactions });
  const [page, older] = await runAs(
    db.app,
    "cat",
    async (tx) => [await readPage(tx, "open", null), await readOlder(tx, "open", 2)] as const,
    SNAPSHOT,
  );
  expect(page.rows[0]).toMatchObject({ rev: 3, reactions });
  expect(older.rows[0]).toMatchObject({ rev: 3, reactions });
  expect(await runAs(db.app, "ann", (tx) => editMessage(tx, "m_open", "new text"))).toMatchObject({ reactions });

  const clientMsgId = newClientId();
  const send = () =>
    runAs(db.app, "ann", (tx) => sendMessage(tx, { conversationId: "open", clientMsgId, body: "again" }));
  const { id } = await send();
  await react("ben", id);
  expect(await send()).toMatchObject({ id, reactions: [{ emoji: "👍", by: ["ben"] }] });
});

it("says on or off, so repeating it changes nothing", async () => {
  expect((await react("cat", "m_open")).rev).toBe(1);
  expect((await react("cat", "m_open")).rev).toBe(1);
  expect(await stored()).toHaveLength(1);
  expect((await react("ann", "m_open", "👍", false)).rev).toBe(1);
  const off = await react("cat", "m_open", "👍", false);
  expect(off.rev).toBe(2);
  expect(off.reactions).toBeUndefined();
  expect((await react("cat", "m_open", "👍", false)).rev).toBe(2);
});

it("refuses everyone who can't see the message, with the same answer as for one that doesn't exist", async () => {
  await react("ann", "m_secret");
  for (const [user, id] of [
    ["cat", "m_secret"],
    ["cat", "m_dm"],
    ["cat", "m_unjoined"],
    ["dan", "m_open"],
    ["dan", "no-such-message"],
  ] as const) {
    await expect(react(user, id), `${user} ${id}`).rejects.toThrow(NotAMember);
  }
  // Without a user.
  expect((await db.raw.query("SELECT access.set_reaction('m_open', '👍', true)")).rows).toEqual([]);
  expect(await stored()).toHaveLength(1);
  // Nor can they read who reacted, whatever they ask for.
  const see = (user: string) => runAs(db.app, user, (tx) => tx.select().from(messageReactions));
  expect([await see("ben"), await see("cat"), await see("dan")].map((rows) => rows.length)).toEqual([1, 0, 0]);
  for (const change of ["DELETE FROM message_reactions", "UPDATE message_reactions SET emoji = 'x'"]) {
    await expect(
      runAs(db.app, "ann", (tx) => tx.execute(change)),
      change,
    ).rejects.toThrow();
  }
});

it("stops with the membership, and keeps what was there", async () => {
  await react("cat", "m_open");
  await runAs(db.app, "cat", (tx) => removeFromChannel(tx, "open", "cat"));
  await expect(react("cat", "m_open", "👍", false)).rejects.toThrow(NotAMember);
  const page = await runAs(db.app, "ann", (tx) => readPage(tx, "open", null), SNAPSHOT);
  expect(page.rows[0]!.reactions).toEqual([{ emoji: "👍", by: ["cat"] }]);
});

it("can't slip in after a removal that happens at the same time", async () => {
  for (let round = 0; round < 10; round++) {
    await db.owner.query(
      "INSERT INTO conversation_members (conversation_id, profile_id) VALUES ('open', 'cat') ON CONFLICT DO NOTHING",
    );
    const [reacted] = await Promise.allSettled([
      react("cat", "m_open", all[round]!),
      runAs(db.app, "cat", (tx) => removeFromChannel(tx, "open", "cat")),
    ]);
    if (reacted.status === "rejected") expect(reacted.reason).toBeInstanceOf(NotAMember);
    expect(await stored()).toHaveLength(reacted.status === "fulfilled" ? 1 : 0);
    await expect(react("cat", "m_open")).rejects.toThrow(NotAMember);
    await db.owner.query("DELETE FROM message_reactions");
  }
});

it("works in a direct message until one of the two has left", async () => {
  expect(await react("ben", "m_dm")).toMatchObject({ reactions: [{ emoji: "👍", by: ["ben"] }] });
  await runAs(db.app, "ben", (tx) => removeFromClub(tx, "run", "ben", false));
  await expect(react("ann", "m_dm")).rejects.toThrow(NotAMember);
  const page = await runAs(db.app, "ann", (tx) => readPage(tx, "dm", null), SNAPSHOT);
  expect(page.rows[0]!.reactions).toHaveLength(1);
});

it("goes with the message, and can't come back", async () => {
  await react("cat", "m_open");
  expect((await runAs(db.app, "ann", (tx) => deleteMessage(tx, "m_open"))).reactions).toBeUndefined();
  expect(await stored()).toEqual([]);
  await expect(react("cat", "m_open")).rejects.toThrow(NotAMember);
});

it("keeps to the most a message can have, also when everyone reacts at once", async () => {
  const attempts = all
    .slice(0, MAX_EMOJI + 10)
    .map((emoji, i) => react(["ann", "ben", "cat"][i % 3]!, "m_open", emoji));
  await Promise.all(attempts);
  const { rows } = await db.owner.query("SELECT emoji, profile_id FROM message_reactions");
  expect(rows).toHaveLength(MAX_EMOJI);
  // Anyone can still join in with one that is there.
  const { emoji, profile_id: taken } = rows[0];
  const other = ["ann", "ben", "cat"].find((id) => id !== taken)!;
  const { reactions } = await react(other, "m_open", emoji);
  expect(reactions!.find((item) => item.emoji === emoji)!.by).toHaveLength(2);
});

it("counts the same reaction from two tabs once, and survives edits and deletions meanwhile", async () => {
  const both = await Promise.all([react("cat", "m_open"), react("cat", "m_open")]);
  expect(both.map(({ rev }) => rev)).toEqual([1, 1]);
  const jobs = [
    ...["ann", "ben", "cat"].flatMap((user) => ["🔥", "😂"].map((emoji) => react(user, "m_open", emoji))),
    runAs(db.app, "ann", (tx) => editMessage(tx, "m_open", "changed")),
    runAs(db.app, "ann", (tx) => deleteMessage(tx, "m_open")),
  ];
  const failures = (await Promise.allSettled(jobs)).filter((job) => job.status === "rejected");
  // Too late is fine, and a deadlock isn't.
  for (const { reason } of failures) expect(reason).toBeInstanceOf(NotAMember);
  expect(await stored()).toEqual([]);
});

it("has room for every emoji there is", () => {
  expect(Math.max(...all.map((emoji) => Buffer.byteLength(emoji)))).toBeLessThanOrEqual(40);
});
