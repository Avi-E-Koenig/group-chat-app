import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { readClubs } from "./clubs.ts";
import { editProfile } from "./profiles.ts";
import { createTestDb, seedTestClubs, type TestDb } from "./testing.ts";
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

const stored = async () =>
  (await db.owner.query("SELECT id, display_name, avatar_seed FROM profiles ORDER BY id")).rows.map(
    ({ id, display_name, avatar_seed }) => `${id}: ${display_name}, ${avatar_seed}`,
  );
const UNCHANGED = ["ann: Ann, ann", "ben: Ben, ben", "cat: Cat, cat", "dan: Dan, dan"];
const edit = (user: string, name: string, avatarSeed = "new-1") =>
  runAs(db.app, user, (tx) => editProfile(tx, { name, avatarSeed }));

it("changes your own name and avatar, tells only you, and shows in the club", async () => {
  expect(await edit("cat", " Catherine ")).toEqual({ tell: ["cat"] });
  expect(await stored()).toEqual(UNCHANGED.with(2, "cat: Catherine, new-1"));
  const { people } = await runAs(db.app, "ann", readClubs);
  expect(people).toContainEqual({ id: "cat", name: "Catherine", avatarSeed: "new-1" });
});

it("can't be aimed at someone else, not even by the club's owner", async () => {
  for (const user of ["ann", "cat"]) {
    const update = runAs(db.app, user, (tx) =>
      tx.execute(sql`update profiles set display_name = 'Not Ben' where id = 'ben'`),
    );
    await expect(update).rejects.toMatchObject({ cause: { code: "42501" } });
  }
  expect(await stored()).toEqual(UNCHANGED);
});

it("does nothing without a user, or for one without a profile", async () => {
  expect((await db.raw.query("SELECT access.edit_profile('Nobody', 'x') AS id")).rows).toEqual([{ id: null }]);
  expect(await edit("nobody", "Nobody")).toBeNull();
  expect(await stored()).toEqual(UNCHANGED);
});

it("is out of reach for the auth role", async () => {
  const call = db.auth.execute(sql`select access.edit_profile('Ann', 'x')`);
  await expect(call).rejects.toMatchObject({ cause: { code: "42501" } });
});

it.each([
  [0, false],
  [1, true],
  [60, true],
  [61, false],
])("a name of %i characters: %s", async (length, ok) => {
  const name = "é".repeat(length);
  expect(await edit("cat", name)).toEqual(ok ? { tell: ["cat"] } : null);
  expect(await stored()).toEqual(ok ? UNCHANGED.with(2, `cat: ${name}, new-1`) : UNCHANGED);
});

it.each(["", "a b", "../x", "x".repeat(65)])("refuses %j as an avatar", async (seed) => {
  expect(await edit("cat", "Cat", seed)).toBeNull();
  expect(await stored()).toEqual(UNCHANGED);
});

it("refuses a name of only spaces", async () => expect(await edit("cat", "   ")).toBeNull());
