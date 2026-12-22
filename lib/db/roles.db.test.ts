import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { addToChannel, createChannel, removeFromChannel } from "./channels.ts";
import type { Tx } from "./client.ts";
import { deleteClub, joinClub, readClubs, removeFromClub, setRole } from "./clubs.ts";
import { deleteMessage, editMessage, NotAMember, readPage, readUnread, sendMessage } from "./messages.ts";
import { type TestDb, createTestDb, newClientId, seedTestClubs } from "./testing.ts";
import { issueToken } from "../realtime/server/token.ts";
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
const membersOf = async (club: string) =>
  Object.fromEntries(
    (await query("SELECT profile_id, role FROM club_members WHERE club_id = $1 ORDER BY 1", [club])).map(
      ({ profile_id, role }) => [profile_id, role],
    ),
  );
const cutOff = async () =>
  (await query("SELECT profile_id FROM realtime_jobs ORDER BY profile_id")).map(({ profile_id }) => profile_id);
const codeOf = async (club: string) =>
  (await query("SELECT invite_code FROM clubs WHERE id = $1", [club]))[0].invite_code as string;
const say = (user: string, conversationId: string, body: string) =>
  as(user, (tx) => sendMessage(tx, { conversationId, clientMsgId: newClientId(), body }));
const makeAdmin = (user: string) =>
  query("UPDATE club_members SET role = 'admin' WHERE club_id = 'run' AND profile_id = $1", [user]);
const somebodyWaits = () =>
  expect
    .poll(async () => {
      const waiting = "SELECT FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'";
      return (await query(waiting)).length;
    })
    .toBe(1);

describe("removing someone from the club", () => {
  it.each([
    ["ann", "ann", false],
    ["ann", "ben", true],
    ["ann", "cat", true],
    ["ben", "ann", false],
    ["ben", "ben", true],
    ["ben", "cat", true],
    ["cat", "ann", false],
    ["cat", "ben", false],
    ["cat", "cat", true],
    ["dan", "cat", false],
    ["ann", "dan", false],
    ["ann", "nobody", false],
  ])("%s removing %s: %s", async (user, person, may) => {
    const change = await as(user, (tx) => removeFromClub(tx, "run", person, false));
    if (may) expect([...change!.tell].toSorted()).toEqual(["ann", "ben", "cat"]);
    else expect(change).toBeNull();
    const before = { ann: "owner", ben: "admin", cat: "member" };
    expect(await membersOf("run")).toEqual(
      Object.fromEntries(Object.entries(before).filter(([id]) => !may || id !== person)),
    );
    expect(await cutOff()).toEqual(may ? [person] : []);
  });

  it("isn't possible between admins", async () => {
    await makeAdmin("cat");
    expect(await as("ben", (tx) => removeFromClub(tx, "run", "cat", false))).toBeNull();
  });

  it("leaves nothing of the club for them, and their messages for the others", async () => {
    const { id } = await say("ben", "open", "I was here");
    await say("ann", "open", "hey <@ben>");
    await as("ann", (tx) => removeFromClub(tx, "run", "ben", false));
    expect(await as("ben", readClubs)).toMatchObject({ clubs: [] });
    expect(await as("ben", (tx) => readUnread(tx))).toEqual([]);
    for (const channel of ["open", "unjoined", "secret", "nothing"]) {
      await expect(as("ben", (tx) => readPage(tx, channel, null))).rejects.toThrow(NotAMember);
      await expect(say("ben", channel, "still here?")).rejects.toThrow(NotAMember);
      expect(await as("ben", (tx) => addToChannel(tx, channel, "ben"))).toBeNull();
    }
    await expect(as("ben", (tx) => deleteMessage(tx, id))).rejects.toThrow(NotAMember);
    expect(await query("SELECT FROM notifications WHERE recipient_id = 'ben'")).toEqual([]);
    expect((await as("cat", (tx) => readPage(tx, "open", null))).rows.map(({ body }) => body)).toContain("I was here");
  });

  it("doesn't give private channels or old mentions back to someone who returns", async () => {
    await say("ann", "open", "hey <@ben>");
    await as("ben", (tx) => removeFromClub(tx, "run", "ben", false));
    const code = await codeOf("run");
    await as("ben", (tx) => joinClub(tx, code));
    expect(await membersOf("run")).toMatchObject({ ben: "member" });
    await expect(as("ben", (tx) => readPage(tx, "secret", null))).rejects.toThrow(NotAMember);
    expect((await as("ben", (tx) => readUnread(tx))).every(({ count, mentions }) => count + mentions === 0)).toBe(true);
  });

  it("doesn't bring an old mention back when its message is edited after they return", async () => {
    const { id } = await say("ann", "open", "hey <@ben>");
    await as("ben", (tx) => removeFromClub(tx, "run", "ben", false));
    const code = await codeOf("run");
    await as("ben", (tx) => joinClub(tx, code));
    await as("ann", (tx) => editMessage(tx, id, "hey <@ben>!"));
    expect(await query("SELECT FROM notifications")).toEqual([]);
    // Someone new in the text is still told.
    await as("ann", (tx) => editMessage(tx, id, "hey <@ben> and <@cat>!"));
    expect(await query("SELECT recipient_id FROM notifications")).toEqual([{ recipient_id: "cat" }]);
  });

  it("can reset the link with it, but not for someone who leaves", async () => {
    const first = await codeOf("run");
    await as("ann", (tx) => removeFromClub(tx, "run", "ben", false));
    expect(await codeOf("run")).toBe(first);
    await as("ann", (tx) => removeFromClub(tx, "run", "cat", true));
    const second = await codeOf("run");
    expect(second).not.toBe(first);
    expect(await as("cat", (tx) => joinClub(tx, first))).toBeNull();
    await as("cat", (tx) => joinClub(tx, second));
    await as("cat", (tx) => removeFromClub(tx, "run", "cat", true));
    expect(await codeOf("run")).toBe(second);
  });

  it("deletes the private channels they were alone in", async () => {
    const own = await as("cat", (tx) => createChannel(tx, "run", { name: "notes", topic: "" }, true));
    await as("cat", (tx) => removeFromClub(tx, "run", "cat", false));
    expect(await query("SELECT FROM conversations WHERE id = $1", [(own as { channelId: string }).channelId])).toEqual(
      [],
    );
  });

  it("waits for a message that mentions them, and takes its notification along", async () => {
    let removing!: Promise<unknown>;
    await as("ann", async (tx) => {
      await sendMessage(tx, { conversationId: "open", clientMsgId: newClientId(), body: "wait, <@cat>" });
      removing = as("ben", (other) => removeFromClub(other, "run", "cat", false));
      await somebodyWaits();
    });
    await removing;
    expect(await query("SELECT FROM notifications WHERE recipient_id = 'cat'")).toEqual([]);
  });

  it("doesn't work any more for an admin who is demoted at that moment", async () => {
    let removing!: Promise<unknown>;
    await as("ann", async (tx) => {
      await setRole(tx, "run", "ben", "member");
      removing = as("ben", (other) => removeFromClub(other, "run", "cat", true));
      await somebodyWaits();
    });
    expect(await removing).toBeNull();
    expect(await membersOf("run")).toHaveProperty("cat");
  });
});

describe("roles", () => {
  it("are for the owner to give and take, except their own", async () => {
    expect(await as("ann", (tx) => setRole(tx, "run", "cat", "admin"))).toMatchObject({ clubId: "run" });
    expect(await as("ann", (tx) => setRole(tx, "run", "ben", "member"))).toMatchObject({ clubId: "run" });
    expect(await membersOf("run")).toEqual({ ann: "owner", ben: "member", cat: "admin" });
    for (const [user, person] of [
      ["cat", "ben"],
      ["cat", "cat"],
      ["dan", "cat"],
      ["ann", "ann"],
      ["ann", "dan"],
    ] as const) {
      expect(await as(user, (tx) => setRole(tx, "run", person, "member"))).toBeNull();
    }
    expect(await as("ann", (tx) => setRole(tx, "run", "cat", "owner" as "admin"))).toBeNull();
    expect(await membersOf("run")).toEqual({ ann: "owner", ben: "member", cat: "admin" });
  });

  it("let the owner and admins delete any message where they are, and nobody else", async () => {
    const theirs = async (channel = "open", author = "cat") => (await say(author, channel, "oops <@ann>")).id;
    for (const user of ["ann", "ben"]) {
      expect(await as(user, async (tx) => deleteMessage(tx, await theirs()))).toMatchObject({
        body: "",
        deleted: true,
      });
    }
    expect(await query("SELECT FROM notifications")).toEqual([]);
    await as("ann", (tx) => removeFromChannel(tx, "secret", "ann"));
    const [secret, owners] = [await theirs("secret", "ben"), await theirs("open", "ann")];
    await expect(as("ann", (tx) => deleteMessage(tx, secret))).rejects.toThrow(NotAMember);
    await expect(as("cat", (tx) => deleteMessage(tx, owners))).rejects.toThrow(NotAMember);
    await expect(as("dan", (tx) => deleteMessage(tx, owners))).rejects.toThrow(NotAMember);
  });
});

it("answers at once about a message they can't see, even while someone writes there", async () => {
  const { id } = await say("ben", "secret", "hidden");
  await as("ann", async (tx) => {
    await sendMessage(tx, { conversationId: "secret", clientMsgId: newClientId(), body: "still writing" });
    // This would wait for Ann, who waits for this.
    await expect(as("cat", (other) => deleteMessage(other, id))).rejects.toThrow(NotAMember);
  });
});

describe("deleting the club", () => {
  it("is for the owner, and takes everything along", async () => {
    for (const user of ["ben", "cat", "dan"]) expect(await as(user, (tx) => deleteClub(tx, "run"))).toBeNull();
    expect(await as("ann", (tx) => deleteClub(tx, "nothing"))).toBeNull();
    await say("ann", "open", "bye <@cat>");
    const change = await as("ann", (tx) => deleteClub(tx, "run"));
    expect([...change!.tell].toSorted()).toEqual(["ann", "ben", "cat"]);
    expect(await cutOff()).toEqual(["ann", "ben", "cat"]);
    expect(await query("SELECT FROM conversations WHERE club_id = 'run'")).toEqual([]);
    expect(await query("SELECT FROM notifications")).toEqual([]);
    expect(await query("SELECT FROM clubs WHERE id = 'film'")).toHaveLength(1);
  });

  it("survives everyone doing everything at the same time", async () => {
    const code = await codeOf("run");
    // A new user gets a profile from a trigger, and these have one.
    await db.owner.query(`
      BEGIN; SET LOCAL session_replication_role = replica;
      INSERT INTO auth."user" (id, name, email) SELECT id, id, id FROM profiles;
      INSERT INTO auth.session (id, token, user_id, expires_at) SELECT id, id, id, now() + interval '1 day' FROM profiles;
      COMMIT`);
    const jobs = Array.from({ length: 120 }, (_, n) => {
      const user = ["ann", "ben", "cat", "dan"][n % 4]!;
      const person = ["cat", "ben", "dan"][n % 3]!;
      const channel = ["open", "secret", "unjoined"][(n >> 2) % 3]!;
      return [
        () => as(user, (tx) => removeFromClub(tx, "run", person, false)),
        () => as(user, (tx) => joinClub(tx, code)),
        () => as("ann", (tx) => setRole(tx, "run", person, n % 2 ? "admin" : "member")),
        () => as(user, (tx) => addToChannel(tx, channel, person)),
        () => as(user, (tx) => createChannel(tx, "run", { name: `c${n}`, topic: "" }, n % 2 === 0)),
        () =>
          say(user, channel, `hi <@${person}>`)
            .then(async ({ id }) => {
              await as(user, (tx) => editMessage(tx, id, `and <@${user}>`));
              await as("ann", (tx) => deleteMessage(tx, id));
            })
            .catch((error: unknown) => {
              if (!(error instanceof NotAMember)) throw error;
            }),
        () => as(user, (tx) => removeFromChannel(tx, channel, person)),
        () => issueToken(db.app, { id: person, userId: person }, async () => ({}) as never),
      ][n % 8]!();
    });
    // No deadlock, and no other error.
    await Promise.all(jobs);
    const strays = `SELECT FROM conversation_members m JOIN conversations c ON c.id = m.conversation_id
      WHERE NOT EXISTS (SELECT FROM club_members cm WHERE cm.club_id = c.club_id AND cm.profile_id = m.profile_id)`;
    expect(await query(strays)).toEqual([]);
    await Promise.all([
      as("ann", (tx) => deleteClub(tx, "run")),
      ...["ben", "cat", "dan"].flatMap((user) => [
        as(user, (tx) => joinClub(tx, code)),
        as(user, (tx) => removeFromClub(tx, "run", user, false)),
      ]),
    ]);
    expect(await membersOf("run")).toEqual({});
  });
});
