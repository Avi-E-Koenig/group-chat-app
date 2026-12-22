import { sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { ClubDetails } from "../domain/club.ts";
import type { Tx } from "./client.ts";
import { createClub, editClub, joinClub, readClubs, readInvite, resetInvite } from "./clubs.ts";
import { readUnread, sendMessage } from "./messages.ts";
import { type TestDb, createTestDb, newClientId, seedTestClubs } from "./testing.ts";
import { runAs } from "./with-user.ts";

let db: TestDb;
beforeAll(async () => {
  db = await createTestDb();
});
beforeEach(async () => {
  await db.owner.query("TRUNCATE profiles, clubs, realtime_jobs CASCADE");
  await seedTestClubs(db.owner);
});
afterAll(() => db.drop());

const details: ClubDetails = { name: "Chess", description: "Tuesdays", crest: "dice", colorPair: "plum" };
const as = <T>(user: string, work: (tx: Tx) => Promise<T>) => runAs(db.app, user, work);
const query = async (text: string, values: unknown[] = []) => (await db.owner.query(text, values)).rows;
const codeOf = async (club: string) =>
  (await query("SELECT invite_code FROM clubs WHERE id = $1", [club]))[0].invite_code;
const isIn = async (club: string, user: string) =>
  (await query("SELECT FROM club_members WHERE club_id = $1 AND profile_id = $2", [club, user])).length === 1;
const somebodyWaits = () =>
  expect
    .poll(async () => {
      const waiting = "SELECT FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'";
      return (await query(waiting)).length;
    })
    .toBe(1);
/** Clubs with one channel each, all owned by ben, for reaching the limits. */
const fill = (user: string, clubs: number, channelsEach: number) =>
  db.owner.query(
    `WITH c AS (
       INSERT INTO clubs (name, crest, color_pair) SELECT 'Filler ' || n, 'run', 'slate' FROM generate_series(1, $2::int) n RETURNING id
     ), o AS (
       INSERT INTO club_members (club_id, profile_id, role) SELECT id, 'ben', 'owner'::club_role FROM c UNION ALL SELECT id, $1, 'member' FROM c
     ), v AS (
       INSERT INTO conversations (club_id, kind, name) SELECT id, 'public', 'c' || n FROM c, generate_series(1, $3::int) n RETURNING id
     )
     INSERT INTO conversation_members (conversation_id, profile_id) SELECT id, $1 FROM v`,
    [user, clubs, channelsEach],
  );

describe("starting a club", () => {
  it("makes them its owner, in one public main channel", async () => {
    const entry = await as("dan", (tx) => createClub(tx, details));
    const { clubs } = await as("dan", readClubs);
    const club = clubs.find(({ id }) => entry && "clubId" in entry && id === entry.clubId)!;
    expect(club).toMatchObject({
      ...details,
      role: "owner",
      memberIds: ["dan"],
      channels: [{ name: "general", isPrivate: false }],
    });
    expect(club.inviteCode).toMatch(/^[\da-f]{32}$/);
    expect(await query("SELECT is_main, created_by FROM conversations WHERE club_id = $1", [club.id])).toEqual([
      { is_main: true, created_by: "dan" },
    ]);
  });

  it("stops at ten clubs, also when they come at the same time", async () => {
    await fill("cat", 7, 1);
    const entries = await Promise.all(Array.from({ length: 5 }, () => as("cat", (tx) => createClub(tx, details))));
    expect(entries.filter((entry) => entry && "clubId" in entry)).toHaveLength(2);
    expect(entries.filter((entry) => entry && "refusal" in entry && entry.refusal === "too-many-clubs")).toHaveLength(
      3,
    );
  });

  it("does nothing for someone without a profile, or a name that's too long", async () => {
    expect(await as("nobody", (tx) => createClub(tx, details))).toBeNull();
    await expect(as("dan", (tx) => createClub(tx, { ...details, name: "x".repeat(61) }))).rejects.toThrow();
    await expect(as("dan", (tx) => createClub(tx, { ...details, name: "  " }))).rejects.toThrow();
  });
});

describe("the invite link", () => {
  it("shows a stranger the club's face and nothing else", async () => {
    const code = await codeOf("run");
    expect(await as("dan", (tx) => readInvite(tx, code))).toEqual({
      name: "Run",
      crest: "run",
      colorPair: "towpath",
      members: 3,
      clubId: null,
    });
    expect((await as("cat", (tx) => readInvite(tx, code)))?.clubId).toBe("run");
    expect(await as("dan", (tx) => readInvite(tx, "0".repeat(32)))).toBeNull();
    // With no user set, it works for nobody.
    expect((await db.raw.query("SELECT * FROM access.preview_invite($1)", [code])).rows).toEqual([]);
  });

  it("lets them into the public channels only, with everything there already read", async () => {
    const code = await codeOf("run");
    expect(await as("dan", (tx) => joinClub(tx, code))).toEqual({ clubId: "run" });
    const { clubs } = await as("dan", readClubs);
    const run = clubs.find(({ id }) => id === "run")!;
    expect(run.role).toBe("member");
    expect(run.channels.map(({ id }) => id).toSorted()).toEqual(["open", "unjoined"]);
    expect(JSON.stringify(clubs)).not.toContain("secret");
    const unread = await as("dan", (tx) => readUnread(tx));
    expect(unread.filter(({ channelId }) => channelId !== "films").map(({ count }) => count)).toEqual([0, 0]);
  });

  it("changes nothing for someone who is in the club already", async () => {
    const code = await codeOf("run");
    expect(await as("ann", (tx) => joinClub(tx, code))).toEqual({ clubId: "run" });
    // Not into the channel cat never joined, either.
    expect(await as("cat", (tx) => joinClub(tx, code))).toEqual({ clubId: "run" });
    expect(await query("SELECT role FROM club_members WHERE club_id = 'run' AND profile_id = 'ann'")).toEqual([
      { role: "owner" },
    ]);
    expect(
      await query("SELECT FROM conversation_members WHERE conversation_id = 'unjoined' AND profile_id = 'cat'"),
    ).toEqual([]);
  });

  it("is replaced by the owner or an admin, and the old one stops working", async () => {
    const old = await codeOf("run");
    for (const user of ["cat", "dan"]) expect(await as(user, (tx) => resetInvite(tx, "run"))).toBe(false);
    expect(await as("ben", (tx) => resetInvite(tx, "nothing"))).toBe(false);
    expect(await codeOf("run")).toBe(old);

    for (const user of ["ann", "ben"]) expect(await as(user, (tx) => resetInvite(tx, "run"))).toBe(true);
    expect(await as("dan", (tx) => joinClub(tx, old))).toBeNull();
    expect(await as("dan", (tx) => readInvite(tx, old))).toBeNull();
    expect(await as("dan", (tx) => joinClub(tx, "0".repeat(32)))).toBeNull();
    expect(await isIn("run", "dan")).toBe(false);
  });

  it("finds nothing once a reset it had to wait for is through", async () => {
    const old = await codeOf("run");
    let joining!: ReturnType<typeof joinClub>;
    await as("ann", async (tx) => {
      await resetInvite(tx, "run");
      joining = as("dan", (other) => joinClub(other, old));
      await somebodyWaits();
    });
    expect(await joining).toBeNull();
    expect(await isIn("run", "dan")).toBe(false);
  });

  it("counts a message that was on its way as read", async () => {
    const code = await codeOf("run");
    let joining!: ReturnType<typeof joinClub>;
    await as("ann", async (tx) => {
      await sendMessage(tx, { conversationId: "open", clientMsgId: newClientId(), body: "just now" });
      joining = as("dan", (other) => joinClub(other, code));
      await somebodyWaits();
    });
    await joining;
    const open = (await as("dan", (tx) => readUnread(tx))).find(({ channelId }) => channelId === "open");
    expect(open).toMatchObject({ latestSeq: 2, readSeq: 2, count: 0 });
  });

  it("stops at 200 members, 10 clubs and 150 channels", async () => {
    await db.owner.query(`
      WITH p AS (INSERT INTO profiles (id, display_name, avatar_seed) SELECT 'p' || n, 'P', 'p' FROM generate_series(1, 196) n RETURNING id)
      INSERT INTO club_members (club_id, profile_id) SELECT 'run', id FROM p`);
    const code = await codeOf("run");
    await db.owner.query(
      "INSERT INTO profiles (id, display_name, avatar_seed) SELECT 'late' || n, 'L', 'l' FROM generate_series(1, 3) n",
    );
    const entries = await Promise.all([1, 2, 3].map((n) => as(`late${n}`, (tx) => joinClub(tx, code))));
    expect(entries.map((entry) => JSON.stringify(entry)).toSorted()).toEqual([
      '{"clubId":"run"}',
      '{"refusal":"club-full"}',
      '{"refusal":"club-full"}',
    ]);

    // Cat is in one channel, and the film club would add one more.
    await fill("cat", 1, 148);
    const films = await codeOf("film");
    expect(await as("cat", (tx) => joinClub(tx, films))).toEqual({ clubId: "film" });
    const next = (
      await query("INSERT INTO profiles (id, display_name, avatar_seed) VALUES ('eve', 'E', 'e') RETURNING id")
    )[0].id;
    await fill(next, 1, 150);
    expect(await as(next, (tx) => joinClub(tx, films))).toEqual({ refusal: "too-many-channels" });
    await db.owner.query("DELETE FROM conversation_members WHERE profile_id = 'eve'");
    await fill(next, 9, 0);
    expect(await as(next, (tx) => joinClub(tx, films))).toEqual({ refusal: "too-many-clubs" });
    expect(await isIn("film", next)).toBe(false);
  });
});

describe("editing a club", () => {
  it("is for the owner", async () => {
    for (const user of ["ben", "cat", "dan"]) expect(await as(user, (tx) => editClub(tx, "run", details))).toBe(false);
    expect(await as("ann", (tx) => editClub(tx, "nothing", details))).toBe(false);
    expect((await query("SELECT name FROM clubs WHERE id = 'run'"))[0].name).toBe("Run");
    expect(await as("ann", (tx) => editClub(tx, "run", details))).toBe(true);
    expect((await as("cat", readClubs)).clubs[0]).toMatchObject(details);
  });

  it("can't be done around the functions", async () => {
    for (const statement of [
      "UPDATE clubs SET invite_code = 'mine'",
      "INSERT INTO club_members (club_id, profile_id) VALUES ('film', 'ann')",
      "INSERT INTO clubs (name, crest, color_pair) VALUES ('X', 'run', 'slate')",
      "SELECT access.role_in('run')",
      "SELECT access.over_limit(1)",
    ]) {
      await expect(as("ann", (tx) => tx.execute(sql.raw(statement)))).rejects.toMatchObject({
        cause: { code: "42501" },
      });
    }
  });
});

describe("every club has exactly one owner", () => {
  it.each([
    "UPDATE club_members SET role = 'owner' WHERE club_id = 'run' AND profile_id = 'cat'",
    "UPDATE club_members SET role = 'member' WHERE club_id = 'run' AND profile_id = 'ann'",
    "DELETE FROM club_members WHERE club_id = 'run' AND profile_id = 'ann'",
    "INSERT INTO clubs (name, crest, color_pair) VALUES ('Nobody''s', 'run', 'slate')",
  ])("refuses: %s", async (statement) => {
    await expect(db.owner.query(statement)).rejects.toThrow(/owner/);
  });

  it("lets a club go with everyone in it", async () => {
    await db.owner.query("DELETE FROM clubs WHERE id = 'run'");
    expect(await isIn("run", "ann")).toBe(false);
  });
});
