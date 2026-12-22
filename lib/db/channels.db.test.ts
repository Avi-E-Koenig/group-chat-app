import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  addToChannel,
  type ChannelChange,
  createChannel,
  deleteChannel,
  editChannel,
  removeFromChannel,
} from "./channels.ts";
import type { Tx } from "./client.ts";
import { joinClub, readClubs } from "./clubs.ts";
import { NotAMember, readPage, readUnread, sendMessage } from "./messages.ts";
import { type TestDb, createTestDb, newClientId, seedTestClubs } from "./testing.ts";
import { runAs } from "./with-user.ts";

let db: TestDb;
beforeAll(async () => {
  db = await createTestDb();
});
beforeEach(async () => {
  await db.owner.query("TRUNCATE profiles, clubs, realtime_jobs CASCADE");
  // Ann owns the run club, Ben is an admin and Cat a member. Dan is in another club. `secret` holds Ann and Ben.
  await seedTestClubs(db.owner);
  await db.owner.query("TRUNCATE realtime_jobs");
});
afterAll(() => db.drop());

const as = <T>(user: string, work: (tx: Tx) => Promise<T>) => runAs(db.app, user, work);
const query = async (text: string, values: unknown[] = []) => (await db.owner.query(text, values)).rows;
const cutOff = async () =>
  (await query("SELECT profile_id FROM realtime_jobs ORDER BY profile_id")).map(({ profile_id }) => profile_id);
const membersOf = async (channel: string) =>
  (await query("SELECT profile_id FROM conversation_members WHERE conversation_id = $1 ORDER BY 1", [channel])).map(
    ({ profile_id }) => profile_id,
  );
const exists = async (channel: string) =>
  (await query("SELECT FROM conversations WHERE id = $1", [channel])).length === 1;
const details = { name: "kit-swap", topic: "Shoes mostly" };
const idOf = (change: ChannelChange | null) => {
  if (!change || !("channelId" in change)) throw new Error(`Refused: ${JSON.stringify(change)}`);
  return change.channelId;
};
const say = (user: string, conversationId: string, body: string) =>
  as(user, (tx) => sendMessage(tx, { conversationId, clientMsgId: newClientId(), body }));
const somebodyWaits = () =>
  expect
    .poll(async () => {
      const waiting = "SELECT FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'";
      return (await query(waiting)).length;
    })
    .toBe(1);

describe("a new channel", () => {
  it("is listed for the whole club when it's public", async () => {
    const change = await as("cat", (tx) => createChannel(tx, "run", details, false));
    const id = idOf(change);
    expect(change).toMatchObject({ tell: expect.arrayContaining(["ann", "ben", "cat"]) });
    const [club] = (await as("ann", readClubs)).clubs;
    expect(club!.unjoined).toContainEqual({ id, ...details, isPrivate: false, members: 1 });
    expect(await membersOf(id)).toEqual(["cat"]);
  });

  it("leaves no trace for the others when it's private", async () => {
    const change = await as("cat", (tx) => createChannel(tx, "run", details, true));
    const id = idOf(change);
    expect(change).toMatchObject({ tell: ["cat"] });
    await say("cat", id, "psst <@ann>");
    // The owner isn't told either: she isn't in it.
    const seen = await as("ann", async (tx) => [await readClubs(tx), await readUnread(tx)]);
    expect(JSON.stringify(seen)).not.toContain(id);
    expect(JSON.stringify(seen)).not.toContain(details.name);
    await expect(as("ann", (tx) => readPage(tx, id, null))).rejects.toThrow(NotAMember);
    expect(await query("SELECT FROM notifications")).toEqual([]);
  });

  it("can't take a public channel's name, and says nothing about a private one's", async () => {
    await as("ann", (tx) => createChannel(tx, "run", details, true));
    const create = (name: string, isPrivate: boolean) =>
      as("cat", (tx) => createChannel(tx, "run", { ...details, name }, isPrivate));
    expect(await create("kit-swap", false)).toHaveProperty("channelId");
    expect(await create("Kit-Swap", false)).toEqual({ refusal: "name-taken" });
    expect(await create("kit-swap", true)).toHaveProperty("channelId");
    const racing = await Promise.all([1, 2, 3].map(() => create("race", false)));
    expect(racing.filter((change) => change && "channelId" in change)).toHaveLength(1);
  });

  it("needs the club, and stops at 20 per person", async () => {
    expect(await as("dan", (tx) => createChannel(tx, "run", details, false))).toBeNull();
    expect(await as("dan", (tx) => createChannel(tx, "nothing", details, false))).toBeNull();
    await db.owner.query(
      "INSERT INTO conversations (club_id, kind, name, created_by) SELECT 'run', 'public', 'c' || n, 'cat' FROM generate_series(1, 19) n",
    );
    expect(await as("cat", (tx) => createChannel(tx, "run", details, true))).toHaveProperty("channelId");
    expect(await as("cat", (tx) => createChannel(tx, "run", details, true))).toEqual({ refusal: "too-many-created" });
    expect(await as("ben", (tx) => createChannel(tx, "run", details, true))).toHaveProperty("channelId");
  });
});

describe("getting in", () => {
  it("is open for a public channel, with everything there already read", async () => {
    expect(await as("cat", (tx) => addToChannel(tx, "unjoined", "cat"))).toHaveProperty("channelId", "unjoined");
    const unread = await as("cat", (tx) => readUnread(tx, "unjoined"));
    expect(unread[0]).toMatchObject({ latestSeq: 1, readSeq: 1, count: 0 });
    // Again changes nothing.
    expect(await as("cat", (tx) => addToChannel(tx, "unjoined", "cat"))).toHaveProperty("channelId");
  });

  it("takes someone inside for a private one, and answers the same for one that isn't there", async () => {
    for (const channel of ["secret", "nothing", "dm", "films"]) {
      expect(await as("cat", (tx) => addToChannel(tx, channel, "cat"))).toBeNull();
      expect(await as("cat", (tx) => addToChannel(tx, channel, "dan"))).toBeNull();
    }
    expect(await as("ben", (tx) => addToChannel(tx, "secret", "cat"))).toMatchObject({
      tell: expect.arrayContaining(["ann", "ben", "cat"]),
    });
    expect((await as("cat", (tx) => readPage(tx, "secret", null))).rows).toHaveLength(1);
  });

  it("needs the club, and to be in the channel for adding someone else", async () => {
    expect(await as("ann", (tx) => addToChannel(tx, "secret", "dan"))).toBeNull();
    expect(await as("dan", (tx) => addToChannel(tx, "unjoined", "dan"))).toBeNull();
    // Cat could join it, but not send Ben there without being in it.
    expect(await as("cat", (tx) => addToChannel(tx, "unjoined", "ben"))).toBeNull();
  });

  it("stops at 150 channels, whoever does it", async () => {
    await db.owner.query(`
      WITH c AS (INSERT INTO conversations (club_id, kind, name) SELECT 'run', 'private', 'c' || n FROM generate_series(1, 149) n RETURNING id)
      INSERT INTO conversation_members (conversation_id, profile_id) SELECT id, 'cat' FROM c`);
    expect(await as("cat", (tx) => addToChannel(tx, "unjoined", "cat"))).toEqual({ refusal: "too-many-channels" });
    expect(await as("ann", (tx) => addToChannel(tx, "secret", "cat"))).toEqual({ refusal: "person-has-too-many" });
    expect(await as("cat", (tx) => createChannel(tx, "run", details, true))).toEqual({ refusal: "too-many-channels" });
  });

  it("lets someone into a club with more public channels than they have room for", async () => {
    await db.owner.query("UPDATE conversations SET is_main = true WHERE id = 'open'");
    await db.owner.query(
      "INSERT INTO conversations (club_id, kind, name) SELECT 'run', 'public', 'c' || n FROM generate_series(1, 170) n",
    );
    const [{ invite_code: code }] = await query("SELECT invite_code FROM clubs WHERE id = 'run'");
    expect(await as("dan", (tx) => joinClub(tx, code))).toEqual({ clubId: "run" });
    expect(await query("SELECT FROM conversation_members WHERE profile_id = 'dan'")).toHaveLength(150);
    expect(await membersOf("open")).toContain("dan");
  });
});

describe("getting out", () => {
  it("cuts off whoever leaves, and nobody else", async () => {
    await say("ann", "open", "hi <@cat>");
    expect(await as("cat", (tx) => removeFromChannel(tx, "open", "cat"))).toMatchObject({
      tell: expect.arrayContaining(["ann", "ben", "cat"]),
    });
    expect(await cutOff()).toEqual(["cat"]);
    await expect(as("cat", (tx) => readPage(tx, "open", null))).rejects.toThrow(NotAMember);
    expect(await query("SELECT FROM notifications")).toEqual([]);
    expect(await as("cat", (tx) => removeFromChannel(tx, "open", "cat"))).toBeNull();
  });

  it.each([
    ["ann", "ben", true],
    ["ann", "cat", true],
    ["ben", "cat", true],
    ["ben", "ann", false],
    ["cat", "ben", false],
    ["cat", "ann", false],
    ["dan", "cat", false],
  ])("%s taking out %s: %s", async (user, person, may) => {
    const change = await as(user, (tx) => removeFromChannel(tx, "open", person));
    expect(change !== null).toBe(may);
    expect((await membersOf("open")).includes(person)).toBe(!may);
    expect(await cutOff()).toEqual(may ? [person] : []);
  });

  it("isn't for an admin outside the channel, or between admins", async () => {
    await as("cat", (tx) => addToChannel(tx, "unjoined", "cat"));
    expect(await as("ben", (tx) => removeFromChannel(tx, "unjoined", "cat"))).toBeNull();
    await db.owner.query("UPDATE club_members SET role = 'admin' WHERE profile_id = 'cat'");
    expect(await as("ben", (tx) => removeFromChannel(tx, "open", "cat"))).toBeNull();
  });

  it("deletes a private channel with its last person, and keeps a public one", async () => {
    await as("ann", (tx) => removeFromChannel(tx, "secret", "ann"));
    expect(await exists("secret")).toBe(true);
    await as("ben", (tx) => removeFromChannel(tx, "secret", "ben"));
    expect(await exists("secret")).toBe(false);
    await as("ann", (tx) => removeFromChannel(tx, "unjoined", "ann"));
    expect(await exists("unjoined")).toBe(true);
  });

  it("deletes it too when the last two leave at the same time", async () => {
    await Promise.all(["ann", "ben"].map((user) => as(user, (tx) => removeFromChannel(tx, "secret", user))));
    expect(await exists("secret")).toBe(false);
  });

  it("does all of that when someone leaves the club, with one job for all their channels", async () => {
    const own = idOf(await as("ben", (tx) => createChannel(tx, "run", details, true)));
    await db.owner.query("DELETE FROM club_members WHERE club_id = 'run' AND profile_id = 'ben'");
    expect(await exists(own)).toBe(false);
    expect(await exists("secret")).toBe(true);
    expect(await cutOff()).toEqual(["ben"]);
  });

  it("queues everyone when the club goes", async () => {
    await db.owner.query("DELETE FROM clubs WHERE id = 'run'");
    expect(await cutOff()).toEqual(["ann", "ben", "cat"]);
  });

  it("waits for a message on its way, and refuses the next one", async () => {
    let removing!: Promise<unknown>;
    await as("cat", async (tx) => {
      await sendMessage(tx, { conversationId: "open", clientMsgId: newClientId(), body: "last words" });
      removing = as("ann", (other) => removeFromChannel(other, "open", "cat"));
      await somebodyWaits();
    });
    await removing;
    await expect(say("cat", "open", "one more")).rejects.toThrow(NotAMember);
  });

  it("can't be undone by someone adding them while they are removed from the club", async () => {
    const client = await db.owner.connect();
    try {
      // What leaving the club does: its lock first.
      await client.query("BEGIN; SELECT FROM clubs WHERE id = 'run' FOR NO KEY UPDATE");
      const adding = as("ann", (tx) => addToChannel(tx, "secret", "cat"));
      await somebodyWaits();
      await client.query("DELETE FROM club_members WHERE club_id = 'run' AND profile_id = 'cat'; COMMIT");
      expect(await adding).toBeNull();
      expect(await membersOf("secret")).toEqual(["ann", "ben"]);
    } finally {
      client.release();
    }
  });

  it("survives everyone doing everything at once", async () => {
    const users = ["ann", "ben", "cat"];
    const jobs = Array.from({ length: 90 }, (_, n) => {
      const [user, person] = [users[n % 3]!, users[(n * 7 + 1) % 3]!];
      const channel = ["open", "unjoined", "secret"][(n % 5) % 3]!;
      return [
        () => as(user, (tx) => addToChannel(tx, channel, person)),
        () => as(user, (tx) => removeFromChannel(tx, channel, person)),
        () => as(user, (tx) => createChannel(tx, "run", { ...details, name: `c${n}` }, n % 2 === 0)),
        () =>
          say(user, channel, `hi <@${person}>`).catch((error: unknown) => {
            if (!(error instanceof NotAMember)) throw error;
          }),
      ][n % 4]!();
    });
    // No deadlock, and no other error.
    await Promise.all(jobs);
    const abandoned = `SELECT FROM conversations c WHERE kind = 'private'
      AND NOT EXISTS (SELECT FROM conversation_members m WHERE m.conversation_id = c.id)`;
    expect(await query(abandoned)).toEqual([]);
  });
});

describe("changing a channel", () => {
  it("is for anyone in it", async () => {
    expect(await as("cat", (tx) => editChannel(tx, "open", details))).toHaveProperty("channelId", "open");
    expect((await query("SELECT name, topic FROM conversations WHERE id = 'open'"))[0]).toEqual(details);
    for (const channel of ["secret", "unjoined", "films", "nothing"]) {
      expect(await as("cat", (tx) => editChannel(tx, channel, details))).toBeNull();
    }
    expect(await as("ann", (tx) => editChannel(tx, "unjoined", details))).toEqual({ refusal: "name-taken" });
    // Its own name is no clash.
    expect(await as("ann", (tx) => editChannel(tx, "open", { ...details, topic: "" }))).toHaveProperty("channelId");
  });

  it("can be deleted by whoever made it while they are in it, the owner and admins", async () => {
    const make = async () => {
      const id = idOf(await as("cat", (tx) => createChannel(tx, "run", details, true)));
      await as("cat", (tx) => addToChannel(tx, id, "ben"));
      return id;
    };
    const first = await make();
    expect(await as("ann", (tx) => deleteChannel(tx, first))).toBeNull();
    expect(await as("ben", (tx) => deleteChannel(tx, first))).toMatchObject({ channelId: first });
    expect(await cutOff()).toEqual(["ben", "cat"]);
    const second = await make();
    await as("cat", (tx) => removeFromChannel(tx, second, "cat"));
    expect(await as("cat", (tx) => deleteChannel(tx, second))).toBeNull();
    await as("ben", (tx) => addToChannel(tx, second, "cat"));
    expect(await as("cat", (tx) => deleteChannel(tx, second))).toHaveProperty("channelId");
    expect(await as("cat", (tx) => deleteChannel(tx, "open"))).toBeNull();
  });

  it("keeps the main one", async () => {
    await db.owner.query("UPDATE conversations SET is_main = true WHERE id = 'open'");
    expect(await as("ann", (tx) => deleteChannel(tx, "open"))).toBeNull();
    expect(await exists("open")).toBe(true);
  });
});

describe("a mention of a private channel", () => {
  it("is marked as hidden for those outside, and a deleted one isn't", async () => {
    await say("ann", "open", "see <#secret> and <#nothing> and <#unjoined>");
    const last = async (user: string) => (await as(user, (tx) => readPage(tx, "open", null))).rows.at(-1)!;
    expect((await last("cat")).hiddenChannels).toEqual(["secret"]);
    expect(await last("ann")).not.toHaveProperty("hiddenChannels");
    await db.owner.query("DELETE FROM conversations WHERE id = 'secret'");
    expect(await last("cat")).not.toHaveProperty("hiddenChannels");
  });

  it("says nothing about other clubs, or to someone outside the conversation", async () => {
    await db.owner.query(
      "INSERT INTO conversations (id, club_id, kind, name) VALUES ('vault', 'film', 'private', 'vault')",
    );
    const ask = async (user: string, id: string) =>
      (await as(user, (tx) => tx.execute(`SELECT * FROM access.hidden_channels('open', ARRAY['${id}'])`))) as {
        rows: unknown[];
      };
    expect((await ask("cat", "secret")).rows).toHaveLength(1);
    expect((await ask("cat", "vault")).rows).toEqual([]);
    expect((await ask("dan", "secret")).rows).toEqual([]);
  });
});
