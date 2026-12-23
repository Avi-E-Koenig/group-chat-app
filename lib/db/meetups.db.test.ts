import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { type MeetupDetails, momentOf, wallTime } from "../domain/meetup.ts";
import { addToChannel, deleteChannel, removeFromChannel } from "./channels.ts";
import { deleteClub, readClubs, removeFromClub, setRole } from "./clubs.ts";
import { cancelMeetup, editMeetup, planMeetup, readMeetups, seeMeetups, setGoing } from "./meetups.ts";
import { meetupGoing, meetups } from "./schema.ts";
import { createTestDb, seedTestClubs, type TestDb } from "./testing.ts";
import { runAs } from "./with-user.ts";

let db: TestDb;
beforeAll(async () => {
  db = await createTestDb();
});
beforeEach(async () => {
  await db.owner.query("TRUNCATE profiles, clubs, realtime_jobs CASCADE");
  // Ann (owner), Ben (admin) and Cat are in `open`, Ann and Ben in `secret` and in `dm`. Dan is in another club.
  await seedTestClubs(db.owner);
});
afterAll(() => db.drop());

const DAY = 24 * 60 * 60 * 1000;
const inDays = (days: number): MeetupDetails => ({
  ...{ title: "Canal loop", place: "Brindley Bridge", measure: "8.2 km", timeZone: "Europe/London" },
  startsLocal: `${wallTime(Date.now() + days * DAY, "Europe/London").slice(0, 10)}T19:00`,
});
const plan = (user: string, channel = "open", details = inDays(3)) =>
  runAs(db.app, user, (tx) => planMeetup(tx, channel, details));
const edit = (user: string, id: string, details = inDays(4)) =>
  runAs(db.app, user, (tx) => editMeetup(tx, id, details));
const cancel = (user: string, id: string) => runAs(db.app, user, (tx) => cancelMeetup(tx, id, "Storm"));
const see = async (user: string, channel = "open") => (await runAs(db.app, user, readMeetups)).get(channel);
async function planned(user: string, channel = "open"): Promise<string> {
  const entry = await plan(user, channel);
  if (!entry || "refusal" in entry) throw new Error("Not planned");
  return entry.id;
}
/** As if it had started an hour ago. */
const start = (id: string) =>
  db.owner.query(
    "UPDATE meetups SET starts_local = date_trunc('minute', now() AT TIME ZONE time_zone - interval '1 hour') WHERE id = $1",
    [id],
  );
const leave = (user: string, channel = "open") => runAs(db.app, user, (tx) => removeFromChannel(tx, channel, user));

it("lets anyone in the channel plan one, and shows it to those in there only", async () => {
  const id = await planned("ann", "secret");
  expect(await see("ben", "secret")).toMatchObject({ id, ...inDays(3), organizerId: "ann", goingIds: ["ann"], rev: 0 });
  for (const user of ["cat", "dan"]) {
    expect((await runAs(db.app, user, readMeetups)).size).toBe(0);
    expect(JSON.stringify(await runAs(db.app, user, readClubs))).not.toContain(id);
    expect(await runAs(db.app, user, (tx) => tx.select().from(meetupGoing))).toEqual([]);
  }
  expect((await planned("cat")).length).toBeGreaterThan(0);
  // A public channel shows it once you join.
  const elsewhere = await planned("ann", "unjoined");
  expect(await see("cat", "unjoined")).toBeUndefined();
  await runAs(db.app, "cat", (tx) => addToChannel(tx, "unjoined", "cat"));
  expect(await see("cat", "unjoined")).toMatchObject({ id: elsewhere });
});

it("gives everyone who may not the same answer as for something that doesn't exist", async () => {
  const secret = await planned("ann", "secret");
  for (const [user, channel] of [
    ["cat", "secret"],
    ["cat", "unjoined"],
    ["cat", "no-such"],
    ["dan", "open"],
    ["ann", "dm"],
  ] as const)
    expect(await plan(user, channel), `${user} ${channel}`).toBeNull();
  // Also when there is something wrong with it.
  expect(await plan("cat", "secret", { ...inDays(3), timeZone: "Foo/Bar+3" })).toBeNull();
  expect(await plan("ann", "dm", { ...inDays(3), timeZone: "Foo/Bar+3" })).toBeNull();
  for (const [user, id] of [
    ["cat", secret],
    ["dan", secret],
    ["ann", "no-such"],
  ] as const) {
    expect(await edit(user, id)).toBeNull();
    expect(await cancel(user, id)).toBeNull();
  }
  // Without a user.
  const call = "SELECT * FROM access.plan_meetup('open', 'a', 'b', 'c', '2030-01-01', 'UTC')";
  expect((await db.raw.query(call)).rows).toEqual([]);
  expect((await db.raw.query("SELECT * FROM access.cancel_meetup($1, 'x')", [secret])).rows).toEqual([]);
  // Nor by writing to the tables.
  for (const change of [
    "DELETE FROM meetups",
    "UPDATE meetups SET title = 'x'",
    `INSERT INTO meetup_going (meetup_id, profile_id) VALUES ('${secret}', 'ben')`,
  ])
    await expect(
      runAs(db.app, "ann", (tx) => tx.execute(change)),
      change,
    ).rejects.toThrow();
});

it("doesn't wait for a lock, which would show that the meet-up exists", async () => {
  const secret = await planned("ann", "secret");
  const holder = await db.owner.connect();
  try {
    await holder.query("BEGIN");
    await holder.query("SELECT FROM clubs FOR UPDATE");
    await holder.query("SELECT FROM conversations FOR UPDATE");
    expect(await Promise.all([plan("cat", "secret"), edit("cat", secret), cancel("dan", secret)])).toEqual([
      null,
      null,
      null,
    ]);
  } finally {
    await holder.query("ROLLBACK");
    holder.release();
  }
});

it("has one at a time, until it has started or was canceled, and keeps the old ones out of sight", async () => {
  const first = await planned("ann");
  expect(await plan("cat")).toEqual({ refusal: "already-planned" });
  await start(first);
  const second = await planned("cat");
  await cancel("cat", second);
  const third = await planned("ben");
  expect((await see("ann"))!.id).toBe(third);
  expect(await runAs(db.app, "ann", (tx) => tx.select({ id: meetups.id }).from(meetups))).toEqual([{ id: third }]);
  expect(await runAs(db.app, "ann", (tx) => tx.select().from(meetupGoing))).toHaveLength(1);
  expect((await db.owner.query("SELECT FROM meetups")).rowCount).toBe(3);
  // The old one can't be changed either.
  expect([await edit("ann", first), await cancel("cat", second)]).toEqual([null, null]);
});

it("plans only one when two do it at the same moment", async () => {
  for (let round = 0; round < 5; round++) {
    const answers = await Promise.all(["ann", "ben", "cat"].map((user) => plan(user)));
    expect(answers.filter((answer) => answer && "id" in answer)).toHaveLength(1);
    expect(answers.filter((answer) => answer && "refusal" in answer)).toHaveLength(2);
    await db.owner.query("DELETE FROM meetups");
  }
});

it("can't be planned after a removal that happens at the same time", async () => {
  for (let round = 0; round < 10; round++) {
    await db.owner.query(
      "INSERT INTO conversation_members (conversation_id, profile_id) VALUES ('open', 'cat') ON CONFLICT DO NOTHING",
    );
    const [entry] = await Promise.all([plan("cat"), leave("cat")]);
    const { rows } = await db.owner.query(
      "SELECT organizer_id, (SELECT count(*)::int FROM meetup_going) AS going FROM meetups",
    );
    // Planned first, and then they left.
    expect(rows).toEqual(entry ? [{ organizer_id: "cat", going: 0 }] : []);
    await db.owner.query("DELETE FROM meetups");
  }
});

it("is changed by the organizer, the owner and admins, and by nobody else", async () => {
  const id = await planned("cat");
  expect(await edit("cat", id)).toEqual({ channelId: "open", id, rev: 1 });
  // Nothing new in it.
  expect(await edit("cat", id)).toMatchObject({ rev: 1 });
  expect(await edit("ben", id, { ...inDays(4), title: "Flat loop" })).toMatchObject({ rev: 2 });
  expect(await see("ann")).toMatchObject({ title: "Flat loop", goingIds: ["cat"], organizerId: "cat" });
  await runAs(db.app, "ann", (tx) => setRole(tx, "run", "ben", "member"));
  expect([await edit("ben", id), await cancel("ben", id)]).toEqual([null, null]);
  expect(await cancel("ann", id)).toMatchObject({ rev: 3 });
  expect(await see("cat")).toMatchObject({ canceledReason: "Storm" });
  expect([await edit("cat", id), await cancel("cat", id)]).toEqual([{ refusal: "canceled" }, { refusal: "canceled" }]);
});

it("is anyone's in the channel once the organizer has left it, and theirs again when they come back", async () => {
  const id = await planned("cat");
  await runAs(db.app, "ann", (tx) => setRole(tx, "run", "ben", "member"));
  expect(await edit("ben", id)).toBeNull();
  await leave("cat");
  expect(await edit("cat", id)).toBeNull();
  expect(await edit("ben", id)).toMatchObject({ id });
  await runAs(db.app, "cat", (tx) => addToChannel(tx, "open", "cat"));
  expect([await cancel("ben", id), await cancel("cat", id)]).toEqual([null, expect.objectContaining({ id })]);
});

it("can't be changed once it has started", async () => {
  const id = await planned("cat");
  await start(id);
  for (const change of [edit, cancel]) expect(await change("cat", id)).toEqual({ refusal: "already-started" });
});

it("drops whoever leaves before it starts, and keeps who went", async () => {
  const id = await planned("cat");
  await leave("cat");
  expect(await see("ann")).toMatchObject({ id, goingIds: [], rev: 1, organizerId: "cat" });

  const other = await planned("ben", "secret");
  await start(other);
  await runAs(db.app, "ben", (tx) => removeFromClub(tx, "run", "ben", false));
  expect(await see("ann", "secret")).toMatchObject({ goingIds: ["ben"], rev: 0 });
});

it("goes with its channel and its club", async () => {
  await planned("ann", "secret");
  await planned("cat");
  await runAs(db.app, "ann", (tx) => deleteChannel(tx, "secret"));
  expect((await db.owner.query("SELECT FROM meetups")).rowCount).toBe(1);
  await runAs(db.app, "ann", (tx) => deleteClub(tx, "run"));
  expect((await db.owner.query("SELECT FROM meetups")).rowCount).toBe(0);
});

it("refuses a start that is over, too far away, in a skipped hour or in a made-up zone", async () => {
  const at = (startsLocal: string, timeZone = "Europe/London") =>
    plan("ann", "open", { ...inDays(3), startsLocal, timeZone });
  expect(await plan("ann", "open", inDays(-1))).toEqual({ refusal: "in-the-past" });
  expect(await plan("ann", "open", inDays(367))).toEqual({ refusal: "too-far-ahead" });
  for (const zone of ["Foo/Bar+3", "Europe/Nowhere", "europe/london"])
    expect(await at(inDays(3).startsLocal, zone), zone).toEqual({ refusal: "unknown-zone" });
  const { rows } = await db.owner.query(
    "SELECT access.refuse_start('2027-03-28 01:30', 'Europe/London') AS skipped, access.refuse_start('2027-03-28 02:00', 'Europe/London') AS after",
  );
  expect(rows[0].skipped).toBe("no-such-time");
  expect(rows[0].after).not.toBe("no-such-time");
  expect(await see("ann")).toBeUndefined();
  // The same for a change, but a correction of the title needs no new start.
  const id = await planned("ann");
  expect(await edit("ann", id, inDays(-1))).toEqual({ refusal: "in-the-past" });
  expect(await edit("ann", id, { ...inDays(3), timeZone: "Foo/Bar+3" })).toEqual({ refusal: "unknown-zone" });
  expect(await see("ann")).toMatchObject({ rev: 0, ...inDays(3) });
});

it("agrees with the browser on every hour around the clock changes", async () => {
  const zones = [
    "Europe/London",
    "Europe/Dublin",
    "America/New_York",
    "America/St_Johns",
    "Australia/Lord_Howe",
    "Africa/Cairo",
    "Asia/Kathmandu",
    "Pacific/Chatham",
    "UTC",
  ];
  const days = [
    "2026-10-25",
    "2026-10-29",
    "2026-11-01",
    "2027-03-14",
    "2027-03-28",
    "2027-04-04",
    "2027-04-29",
    "2027-04-30",
    "2026-10-04",
    "2026-09-27",
    "2027-10-28",
  ];
  const { rows } = await db.owner.query(
    `SELECT to_char(starts, 'YYYY-MM-DD"T"HH24:MI') AS local, zone, starts AT TIME ZONE zone AS at,
        (starts AT TIME ZONE zone) AT TIME ZONE zone <> starts AS skipped
      FROM unnest($1::text[]) zone, unnest($2::date[]) day,
        generate_series(day::timestamp, day + interval '23 hours 45 minutes', interval '15 minutes') starts`,
    [zones, days],
  );
  expect(rows).toHaveLength(zones.length * days.length * 96);
  expect(rows.some(({ skipped }) => skipped)).toBe(true);
  const wrong = rows.filter(
    ({ local, zone, at, skipped }) => momentOf(local, zone) !== (skipped ? null : at.getTime()),
  );
  expect(wrong).toEqual([]);
});

const go = (user: string, id: string, on = true) => runAs(db.app, user, (tx) => setGoing(tx, id, on));
const news = async (user: string) =>
  [...(await runAs(db.app, user, readMeetups))].filter(([, { newsAt }]) => newsAt).map(([channelId]) => channelId);
const seen = async (user: string, channel = "open", upTo?: string) =>
  runAs(db.app, user, (tx) => seeMeetups(tx, channel, upTo ?? new Date(Date.now() + 1000).toISOString()));
const notified = async () =>
  (
    await db.owner.query(
      "SELECT recipient_id AS to, kind, seen_at IS NOT NULL AS seen FROM notifications WHERE meetup_id IS NOT NULL ORDER BY 1",
    )
  ).rows;

it("counts everyone's own answer once", async () => {
  const id = await planned("ann");
  expect(await go("cat", id)).toEqual({ channelId: "open", id, rev: 1 });
  expect(await go("cat", id)).toMatchObject({ rev: 1 });
  expect(await go("ben", id)).toMatchObject({ rev: 2 });
  expect((await see("cat"))!.goingIds).toEqual(["ann", "cat", "ben"]);
  // Whoever planned it can stay at home too.
  expect(await go("ann", id, false)).toMatchObject({ rev: 3 });
  expect(await go("ann", id, false)).toMatchObject({ rev: 3 });
  expect((await see("ben"))!.goingIds).toEqual(["cat", "ben"]);
});

it("takes no answer from outside the channel, and says nothing about why", async () => {
  const secret = await planned("ann", "secret");
  for (const [user, id] of [
    ["cat", secret],
    ["dan", secret],
    ["cat", "no-such"],
  ] as const)
    expect(await go(user, id), user).toBeNull();
  expect((await db.raw.query("SELECT * FROM access.set_going($1, true)", [secret])).rows).toEqual([]);
  await expect(
    runAs(db.app, "ann", (tx) => tx.execute(`SELECT access.notify_going('${secret}', 'meetup_changed')`)),
  ).rejects.toThrow();
  expect((await see("ann", "secret"))!.goingIds).toEqual(["ann"]);
});

it("doesn't wait for a lock before turning an answer away", async () => {
  const secret = await planned("ann", "secret");
  const holder = await db.owner.connect();
  try {
    await holder.query("BEGIN");
    await holder.query("SELECT FROM conversations FOR UPDATE");
    expect(await go("cat", secret)).toBeNull();
  } finally {
    await holder.query("ROLLBACK");
    holder.release();
  }
});

it("takes no answer once it has started, was canceled or was replaced", async () => {
  const first = await planned("ann");
  await start(first);
  expect(await go("cat", first)).toEqual({ refusal: "already-started" });
  expect(await go("ann", first, false)).toEqual({ refusal: "already-started" });
  const second = await planned("ann");
  expect(await go("cat", first)).toBeNull();
  await cancel("ann", second);
  expect(await go("cat", second)).toEqual({ refusal: "canceled" });
});

it("never leaves someone going who was removed or answered too late", async () => {
  for (let round = 0; round < 10; round++) {
    await db.owner.query("DELETE FROM meetups");
    await db.owner.query(
      "INSERT INTO conversation_members (conversation_id, profile_id) VALUES ('open', 'cat') ON CONFLICT DO NOTHING",
    );
    const id = await planned("ann");
    await Promise.all([go("cat", id), leave("cat")]);
    expect((await see("ann"))!.goingIds).toEqual(["ann"]);

    const [answer] = await Promise.all([go("ben", id), cancel("ann", id)]);
    const isGoing = (await see("ann"))!.goingIds.includes("ben");
    expect(isGoing).toBe("id" in answer!);
    // Whoever was going when it was canceled hears of it.
    expect((await notified()).length).toBe(isGoing ? 1 : 0);
  }
});

it("tells those going about another time or place, and not about a typo", async () => {
  const id = await planned("ann");
  await go("cat", id);
  await edit("ann", id, { ...inDays(3), title: "Canal loop!", measure: "8 km" });
  expect(await notified()).toEqual([]);
  await edit("ben", id, { ...inDays(3), place: "Lock 17" });
  // Not whoever changed it, nor anyone who isn't going.
  expect(await notified()).toEqual([
    { to: "ann", kind: "meetup_changed", seen: false },
    { to: "cat", kind: "meetup_changed", seen: false },
  ]);
  expect([await news("ann"), await news("ben"), await news("cat")]).toEqual([["open"], [], ["open"]]);

  expect(await seen("cat", "open")).toEqual(["cat"]);
  expect([await news("ann"), await news("cat")]).toEqual([["open"], []]);
  // The next change is news again, in the same row.
  await cancel("ann", id);
  expect(await notified()).toEqual([
    { to: "ann", kind: "meetup_changed", seen: false },
    { to: "cat", kind: "meetup_canceled", seen: false },
  ]);
  expect(await news("cat")).toEqual(["open"]);
  // Also seen when someone has planned the next one since.
  await planned("ben");
  await seen("cat", "open");
  expect(await news("cat")).toEqual([]);
});

it("keeps a private channel's news from someone who left, and leaves mentions alone", async () => {
  const id = await planned("ann", "secret");
  await go("ben", id);
  await edit("ann", id, { ...inDays(3), place: "Lock 17" });
  expect(await news("ben")).toEqual(["secret"]);
  expect(await seen("cat", "secret")).toEqual(["cat"]);
  expect(await news("ben")).toEqual(["secret"]);
  await leave("ben", "secret");
  expect(await news("ben")).toEqual([]);
  expect(await notified()).toEqual([]);
});

it("isn't seen by a look that was shown an earlier change", async () => {
  const id = await planned("ann");
  await go("cat", id);
  await edit("ann", id, { ...inDays(3), place: "Lock 17" });
  const { newsAt } = (await see("cat"))!;
  await cancel("ann", id);
  await seen("cat", "open", newsAt);
  expect(await news("cat")).toEqual(["open"]);
  await seen("cat", "open", (await see("cat"))!.newsAt);
  expect(await news("cat")).toEqual([]);
});
