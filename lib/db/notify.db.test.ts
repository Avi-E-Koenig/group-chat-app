import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const { createTestDb, newClientId, reply, seedTestClubs } = await import("./testing.ts");
const { channelLevels, clubMutes, quietHours } = await import("./schema.ts");
const { runAs } = await import("./with-user.ts");
const { readClubs, removeFromClub } = await import("./clubs.ts");
const { addToChannel, removeFromChannel } = await import("./channels.ts");
const { editMessage, sendMessage } = await import("./messages.ts");
const { readQuietHours, readQuietUntil, setClubMuted, setLevel, setQuietHours } = await import("./notify.ts");
const { cancelMeetup, editMeetup, planMeetup, readMeetups, seeMeetups, setGoing } = await import("./meetups.ts");
const { lookAtQuiet } = await import("../domain/notify.ts");
const { wallTime } = await import("../domain/meetup.ts");
type Level = import("../domain/notify.ts").Level;

let db: Awaited<ReturnType<typeof createTestDb>>;
beforeAll(async () => void (db = await createTestDb()));
afterAll(() => db.drop());
beforeEach(async () => {
  await db.owner.query("TRUNCATE clubs, profiles, realtime_jobs CASCADE");
  await seedTestClubs(db.owner);
});

const level = (user: string, conversation: string, to: Level) =>
  runAs(db.app, user, (tx) => setLevel(tx, conversation, to));
const mute = (user: string, club: string, on = true) => runAs(db.app, user, (tx) => setClubMuted(tx, club, on));
const stored = async () =>
  (await db.owner.query("SELECT profile_id AS who, conversation_id AS what, level FROM channel_levels ORDER BY 1, 2"))
    .rows;
const muted = async () => (await db.owner.query("SELECT profile_id AS who, club_id AS what FROM club_mutes")).rows;
const HOUR = 60 * 60 * 1000;
/** Quiet hours in UTC from and to so many hours from now. */
const around = (from: number, to: number) => {
  const time = (hours: number) => new Date(Date.now() + hours * HOUR).toISOString().slice(11, 16);
  return { starts: time(from), ends: time(to), timeZone: "UTC" };
};

describe("a channel's level", () => {
  it("is set by those in it, for themselves, and everything is no row at all", async () => {
    expect(await level("cat", "open", "mentions")).toEqual({ owner: "cat" });
    expect(await level("cat", "open", "muted")).toEqual({ owner: "cat" });
    expect(await level("ann", "secret", "mentions")).toEqual({ owner: "ann" });
    expect(await stored()).toEqual([
      { who: "ann", what: "secret", level: "mentions" },
      { who: "cat", what: "open", level: "muted" },
    ]);
    expect(await level("cat", "open", "everything")).toEqual({ owner: "cat" });
    expect(await stored()).toHaveLength(1);
  });

  it("gives everyone else the same answer, whether the channel exists or not", async () => {
    for (const [user, conversation] of [
      ["cat", "secret"],
      ["cat", "unjoined"],
      ["dan", "open"],
      ["cat", "nothing"],
    ] as const)
      expect(await level(user, conversation, "muted"), conversation).toBeNull();
    expect(await level("cat", "open", "loud" as Level)).toBeNull();
    expect((await db.raw.query("SELECT access.set_level('open', 'muted') AS done")).rows).toEqual([{ done: null }]);
    expect(await stored()).toEqual([]);
  });

  it("is everything or muted in a direct message", async () => {
    expect(await level("ann", "dm", "mentions")).toBeNull();
    expect(await level("ann", "dm", "muted")).toEqual({ owner: "ann" });
    const { clubs } = await runAs(db.app, "ann", readClubs);
    expect(clubs[0]!.directMessages).toEqual([{ id: "dm", personId: "ben", level: "muted" }]);
  });

  it("goes when they leave the channel or the club", async () => {
    await level("cat", "open", "muted");
    await level("ben", "open", "muted");
    await level("ben", "dm", "muted");
    await runAs(db.app, "cat", (tx) => removeFromChannel(tx, "open", "cat"));
    await runAs(db.app, "cat", (tx) => addToChannel(tx, "open", "cat"));
    expect((await stored()).map(({ who }) => who)).toEqual(["ben", "ben"]);
    await runAs(db.app, "ann", (tx) => removeFromClub(tx, "run", "ben", false));
    expect(await stored()).toEqual([]);
  });

  it("doesn't outlive a removal that it had to wait for, or the other way round", async () => {
    for (const isRemovalFirst of [true, false]) {
      await runAs(db.app, "ann", (tx) => addToChannel(tx, "open", "cat"));
      const remove = () => runAs(db.app, "ann", (tx) => removeFromChannel(tx, "open", "cat"));
      const set = () => level("cat", "open", "muted");
      await Promise.all(isRemovalFirst ? [remove(), set()] : [set(), remove()]);
      expect(await stored()).toEqual([]);
    }
  });
});

describe("a club's mute", () => {
  it("is for members, and goes when they leave", async () => {
    expect(await mute("cat", "run")).toEqual({ owner: "cat" });
    expect(await mute("cat", "run")).toEqual({ owner: "cat" });
    expect(await mute("cat", "film")).toBeNull();
    expect(await mute("cat", "nothing")).toBeNull();
    expect((await runAs(db.app, "cat", readClubs)).clubs[0]!.isMuted).toBe(true);
    expect((await runAs(db.app, "ann", readClubs)).clubs[0]).not.toHaveProperty("isMuted");
    expect(await muted()).toEqual([{ who: "cat", what: "run" }]);
    await runAs(db.app, "cat", (tx) => removeFromClub(tx, "run", "cat", false));
    expect(await muted()).toEqual([]);
  });

  it("can be taken back", async () => {
    await mute("cat", "run");
    expect(await mute("cat", "run", false)).toEqual({ owner: "cat" });
    expect(await muted()).toEqual([]);
  });
});

it("lets everyone read their own settings only, and write none directly", async () => {
  await level("ann", "open", "muted");
  await mute("ann", "run");
  await runAs(db.app, "ann", (tx) => setQuietHours(tx, around(-1, 1)));
  for (const table of [channelLevels, clubMutes, quietHours]) {
    expect(await runAs(db.app, "ann", (tx) => tx.select().from(table))).toHaveLength(1);
    expect(await runAs(db.app, "ben", (tx) => tx.select().from(table))).toEqual([]);
    await expect(runAs(db.app, "ann", (tx) => tx.delete(table))).rejects.toThrow();
  }
  for (const table of ["channel_levels", "club_mutes", "quiet_hours"])
    expect((await db.raw.query(`SELECT * FROM ${table}`)).rows).toEqual([]);
  await expect(db.raw.query("SELECT access.has_muted('ann', 'open')")).rejects.toThrow("permission denied");
  await expect(db.raw.query("SELECT access.quiet_end('22:00', '08:00', 'UTC', now())")).rejects.toThrow(
    "permission denied",
  );
});

describe("a reply's notification", () => {
  /** Who was told of the reply with this text, and why. */
  const told = async (body: string) =>
    (
      await db.owner.query(
        "SELECT n.recipient_id AS to, n.kind FROM notifications n JOIN messages m ON m.id = n.message_id WHERE m.body = $1 ORDER BY 1",
        [body],
      )
    ).rows.map(({ to, kind }) => `${to} ${kind}`);
  const idOf = async (body: string) =>
    (await db.owner.query("SELECT id FROM messages WHERE body = $1", [body])).rows[0].id;

  beforeEach(async () => {
    // Ann started it, so all three are in the thread.
    await reply(db, "ben", "in open", "first");
    await reply(db, "cat", "in open", "second");
  });

  it("reaches everyone in the thread, also with mentions only", async () => {
    await level("ann", "open", "mentions");
    await reply(db, "cat", "in open", "third");
    expect(await told("third")).toEqual(["ann reply", "ben reply"]);
  });

  it("skips those who muted the channel or the club, but not when it mentions them", async () => {
    await level("ann", "open", "muted");
    await mute("ben", "run");
    await reply(db, "cat", "in open", "third");
    expect(await told("third")).toEqual([]);
    await reply(db, "cat", "in open", "you <@ann> and <@ben>");
    expect(await told("you <@ann> and <@ben>")).toEqual(["ann mention", "ben mention"]);
  });

  it("isn't left behind for them when an edit takes the mention away", async () => {
    await level("ann", "open", "muted");
    await reply(db, "cat", "in open", "<@ann> <@ben>");
    const id = await idOf("<@ann> <@ben>");
    await runAs(db.app, "cat", (tx) => editMessage(tx, id, "never mind"));
    expect(await told("never mind")).toEqual(["ben reply"]);
    await runAs(db.app, "cat", (tx) => editMessage(tx, id, "yes, <@ann>"));
    expect(await told("yes, <@ann>")).toEqual(["ann mention", "ben reply"]);
  });

  it("isn't held back by another channel's level", async () => {
    await level("ann", "secret", "muted");
    await reply(db, "cat", "in open", "third");
    expect(await told("third")).toEqual(["ann reply", "ben reply"]);
  });

  it("doesn't change mentions in the channel itself", async () => {
    await level("ann", "open", "muted");
    const message = { conversationId: "open", clientMsgId: newClientId(), body: "hi <@ann>" };
    await runAs(db.app, "cat", (tx) => sendMessage(tx, message));
    expect(await told("hi <@ann>")).toEqual(["ann mention"]);
  });
});

it("names the cancellation of a meet-up apart from other changes, also in a muted channel", async () => {
  await level("cat", "open", "muted");
  const news = async () => (await runAs(db.app, "cat", readMeetups)).get("open")!.news;
  const details = (days: number) => ({
    ...{ title: "Loop", place: "Bridge", measure: "8 km", timeZone: "UTC" },
    startsLocal: wallTime(Date.now() + days * 24 * HOUR, "UTC"),
  });
  const planned = await runAs(db.app, "ann", (tx) => planMeetup(tx, "open", details(3)));
  const { id } = planned as { id: string };
  await runAs(db.app, "cat", (tx) => setGoing(tx, id, true));
  expect(await news()).toBeUndefined();
  await runAs(db.app, "ann", (tx) => editMeetup(tx, id, details(4)));
  expect(await news()).toBe("changed");
  await runAs(db.app, "ann", (tx) => cancelMeetup(tx, id, "Storm"));
  expect(await news()).toBe("canceled");
  // Still, once the next one is planned.
  await runAs(db.app, "ann", (tx) => planMeetup(tx, "open", details(5)));
  expect(await news()).toBe("canceled");
  await runAs(db.app, "cat", (tx) => seeMeetups(tx, "open", new Date(Date.now() + HOUR).toISOString()));
  expect(await news()).toBeUndefined();
});

describe("quiet hours", () => {
  const until = (user: string, person: string) => runAs(db.app, user, (tx) => readQuietUntil(tx, person));

  it("are kept as they were given, and refused when they make no sense", async () => {
    const hours = { starts: "22:30", ends: "07:15", timeZone: "Asia/Jerusalem" };
    expect(await runAs(db.app, "cat", (tx) => setQuietHours(tx, hours))).toEqual({ owner: "cat" });
    for (const wrong of [
      { ...hours, ends: hours.starts },
      { ...hours, timeZone: "Europe/Nowhere" },
      { ...hours, ends: null as unknown as string },
    ])
      expect(await runAs(db.app, "cat", (tx) => setQuietHours(tx, wrong))).toBeNull();
    expect(await runAs(db.app, "cat", readQuietHours)).toEqual(hours);
    expect((await runAs(db.app, "cat", readClubs)).quietHours).toEqual(hours);
    expect(JSON.stringify(await runAs(db.app, "ann", readClubs))).not.toContain("22:30");
    expect(await runAs(db.app, "cat", (tx) => setQuietHours(tx, null))).toEqual({ owner: "cat" });
    expect(await runAs(db.app, "cat", readQuietHours)).toBeNull();
  });

  it("tell clubmates until when, only while they last, and strangers nothing", async () => {
    const now = around(-1, 2);
    await runAs(db.app, "cat", (tx) => setQuietHours(tx, now));
    const end = (await until("ann", "cat"))!;
    expect(end.slice(11, 16)).toBe(now.ends);
    expect(Date.parse(end)).toBeGreaterThan(Date.now());
    expect(await until("dan", "cat")).toBeNull();
    expect((await db.raw.query("SELECT access.quiet_until('cat') AS until")).rows).toEqual([{ until: null }]);
    await runAs(db.app, "cat", (tx) => setQuietHours(tx, around(1, 2)));
    expect(await until("ann", "cat")).toBeNull();
    expect(await until("ann", "nobody")).toBeNull();
  });

  it("agree with the browser around the clock changes", async () => {
    const zones = [
      "Europe/London",
      "America/St_Johns",
      "Australia/Lord_Howe",
      "Africa/Cairo",
      "Atlantic/Azores",
      "UTC",
    ];
    const windows = [
      ...[
        ["22:00", "08:00"],
        ["22:00", "01:30"],
        ["01:30", "06:00"],
        ["01:30", "02:15"],
        ["00:15", "00:45"],
      ],
      ...[
        ["23:30", "00:30"],
        ["13:00", "15:00"],
        ["02:00", "01:59"],
        ["03:00", "02:59"],
      ],
    ];
    const days = ["2026-10-25", "2026-10-30", "2026-11-01", "2027-03-14", "2027-03-28", "2027-04-04", "2027-04-30"];
    const { rows } = await db.owner.query(
      `SELECT zone, w->>0 AS starts, w->>1 AS ends, at, access.quiet_end((w->>0)::time, (w->>1)::time, zone, at) AS until
        FROM unnest($1::text[]) zone, jsonb_array_elements($2::jsonb) w, unnest($3::timestamptz[]) day,
          generate_series(day - interval '6 hours', day + interval '12 hours', interval '15 minutes') at`,
      [zones, JSON.stringify(windows), days.map((day) => `${day}T00:00Z`)],
    );
    expect(rows).toHaveLength(zones.length * windows.length * days.length * 73);
    expect(rows.some(({ until }) => until)).toBe(true);
    const wrong = rows.filter(({ zone, starts, ends, at, until }) => {
      const look = lookAtQuiet({ starts, ends, timeZone: zone }, at.getTime());
      return (until?.getTime() ?? null) !== (look.isQuiet ? look.until : null);
    });
    expect(wrong).toEqual([]);
  }, 30_000);
});
