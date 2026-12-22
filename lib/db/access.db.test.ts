import { sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { type TestDb, createTestDb, seedTestClubs } from "./testing.ts";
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

const TABLES = ["profiles", "clubs", "club_members", "conversations", "conversation_members", "messages"];

const idsFor = async (user: string, query: string) => {
  const { rows } = await runAs(
    db.app,
    user,
    (tx) => tx.execute(sql.raw(query)) as unknown as Promise<{ rows: { id: string }[] }>,
  );
  return rows.map(({ id }) => id).sort();
};
const attempt = (user: string, query: string) => runAs(db.app, user, (tx) => tx.execute(sql.raw(query)));
/** Postgres error codes: 42501 is both "permission denied" and "violates row-level security". */
const refused = { cause: { code: "42501" } };

describe("every table", () => {
  it("has row-level security on", async () => {
    const { rows } = await db.owner.query(
      "SELECT relname FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relkind = 'r' AND NOT relrowsecurity",
    );
    expect(rows).toEqual([]);
  });

  it("belongs to the owner, and the app role can't bypass its policies", async () => {
    const { rows } = await db.owner.query(
      `SELECT rolname, rolsuper, rolbypassrls,
        (SELECT count(*)::int FROM pg_class WHERE relowner = r.oid) AS owned
       FROM pg_roles r WHERE rolname LIKE 'usuals_%' ORDER BY 1`,
    );
    expect(rows).toEqual([
      { rolname: "usuals_app", rolsuper: false, rolbypassrls: false, owned: 0 },
      { rolname: "usuals_auth", rolsuper: false, rolbypassrls: false, owned: 0 },
    ]);
  });

  it.each(TABLES)("%s shows nothing when no user is set", async (table) => {
    expect((await db.owner.query(`SELECT FROM ${table}`)).rowCount).toBeGreaterThan(0);
    expect((await db.raw.query(`SELECT FROM ${table}`)).rowCount).toBe(0);
  });

  it("forgets the user when a transaction ends, however it ends", async () => {
    const users = ["ann", "ben", "cat", "dan"];
    await Promise.all(
      Array.from({ length: 40 }, async (_, i) => {
        const query = i % 2 ? "SELECT FROM messages" : "SELECT 1/0";
        await attempt(users[i % 4]!, query).catch(() => {});
        // Straight after, on whichever pooled connection is free.
        const { rows } = (await db.app.execute(sql`SELECT access.me() AS me`)) as unknown as {
          rows: { me: unknown }[];
        };
        expect(rows).toEqual([{ me: null }]);
      }),
    );
  });

  it("refuses a missing user before touching the database", () => {
    expect(() => runAs(db.app, "", async () => {})).toThrow("needs a user");
  });
});

describe("reading", () => {
  it("shows a member their club's people, and a stranger only their own", async () => {
    expect(await idsFor("cat", "SELECT id FROM profiles")).toEqual(["ann", "ben", "cat"]);
    expect(await idsFor("dan", "SELECT id FROM profiles")).toEqual(["dan"]);
    expect(await idsFor("cat", "SELECT id FROM clubs")).toEqual(["run"]);
    expect(await idsFor("dan", "SELECT profile_id AS id FROM club_members")).toEqual(["dan"]);
  });

  it("lists public channels for the club, and private ones and DMs only for their members", async () => {
    expect(await idsFor("ann", "SELECT id FROM conversations")).toEqual(["dm", "open", "secret", "unjoined"]);
    expect(await idsFor("cat", "SELECT id FROM conversations")).toEqual(["open", "unjoined"]);
    expect(await idsFor("dan", "SELECT id FROM conversations")).toEqual(["films"]);
  });

  it("shows messages only in joined conversations", async () => {
    expect(await idsFor("ben", "SELECT id FROM messages")).toEqual(["m_dm", "m_open", "m_secret"]);
    expect(await idsFor("cat", "SELECT id FROM messages")).toEqual(["m_open"]);
  });

  it("doesn't reveal who is in a private channel or a DM", async () => {
    const members = "SELECT profile_id AS id FROM conversation_members WHERE conversation_id IN ('secret', 'dm')";
    expect(await idsFor("cat", members)).toEqual([]);
    expect(await idsFor("ben", members)).toEqual(["ann", "ann", "ben", "ben"]);
  });
});

describe("how far someone has read", () => {
  it.each(["SELECT last_read_seq FROM conversation_members", "SELECT * FROM conversation_members"])(
    "can't be selected, not even your own: %s",
    async (query) => {
      await expect(attempt("ann", query)).rejects.toMatchObject(refused);
    },
  );

  it("can't be set directly", async () => {
    const query = "UPDATE conversation_members SET last_read_seq = 0 WHERE profile_id = 'ben'";
    await expect(attempt("ann", query)).rejects.toMatchObject(refused);
  });
});

describe("losing access", () => {
  it("hides a private channel from someone removed from it", async () => {
    await db.owner.query("DELETE FROM conversation_members WHERE conversation_id = 'secret' AND profile_id = 'ben'");
    expect(await idsFor("ben", "SELECT id FROM conversations")).toEqual(["dm", "open", "unjoined"]);
    expect(await idsFor("ben", "SELECT id FROM messages")).toEqual(["m_dm", "m_open"]);
  });

  it("hides everything in a club, DMs included, and leaves the DM to the other person", async () => {
    await db.owner.query("DELETE FROM club_members WHERE profile_id = 'ben'");
    for (const table of ["clubs", "conversations", "messages"]) {
      expect(await idsFor("ben", `SELECT id FROM ${table}`)).toEqual([]);
    }
    expect(await idsFor("ann", "SELECT id FROM messages")).toContain("m_dm");
  });

  it("doesn't give private channels back to someone who joins the club again", async () => {
    await db.owner.query("DELETE FROM club_members WHERE profile_id = 'ben'");
    await db.owner.query("INSERT INTO club_members (club_id, profile_id) VALUES ('run', 'ben')");
    expect(await idsFor("ben", "SELECT id FROM conversations")).toEqual(["open", "unjoined"]);
    expect(await idsFor("ben", "SELECT id FROM messages")).toEqual([]);
  });

  it("gives a conversation member nothing without the club membership", async () => {
    await db.owner.query("INSERT INTO conversation_members (conversation_id, profile_id) VALUES ('secret', 'dan')");
    expect(await idsFor("dan", "SELECT id FROM messages")).toEqual(["m_films"]);
  });
});

describe("writing", () => {
  it.each([
    "INSERT INTO messages (conversation_id, seq, author_id, client_msg_id, body) VALUES ('open', 2, 'cat', uuidv7(), 'x')",
    "UPDATE conversations SET last_seq = 99",
    "UPDATE messages SET body = 'changed'",
    "INSERT INTO club_members (club_id, profile_id) VALUES ('film', 'cat')",
    "UPDATE club_members SET role = 'owner'",
    "INSERT INTO conversation_members (conversation_id, profile_id) VALUES ('secret', 'cat')",
    "UPDATE conversations SET kind = 'public'",
    "INSERT INTO clubs (name, crest, color_pair) VALUES ('x', 'x', 'x')",
    "INSERT INTO profiles (id, display_name, avatar_seed) VALUES ('x', 'x', 'x')",
    "UPDATE profiles SET display_name = 'x'",
    ...TABLES.map((table) => `DELETE FROM ${table}`),
    "SELECT * FROM realtime_jobs",
    "INSERT INTO realtime_jobs (kind, profile_id) VALUES ('revoke', 'cat')",
    "SET ROLE usuals_auth",
  ])("has no permission to: %s", async (query) => {
    await expect(attempt("cat", query)).rejects.toMatchObject(refused);
  });

  it("sends nothing when no user is set", async () => {
    const { rowCount } = await db.raw.query("SELECT * FROM access.send_message('open', uuidv7(), 'x')");
    expect(rowCount).toBe(0);
    expect((await db.owner.query("SELECT FROM messages WHERE body = 'x'")).rowCount).toBe(0);
  });
});
