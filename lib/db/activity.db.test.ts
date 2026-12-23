import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ACTIVITY_PAGE, type ActivityFrom } from "../domain/activity.ts";

vi.mock("server-only", () => ({}));
const { createTestDb, newClientId, reply, seedTestClubs } = await import("./testing.ts");
const { runAs } = await import("./with-user.ts");
const { deleteMessage, editMessage, readUnread, sendMessage, SNAPSHOT } = await import("./messages.ts");
const { removeFromChannel } = await import("./channels.ts");
const { cancelMeetup, editMeetup, planMeetup, readMeetups, seeMeetups, setGoing } = await import("./meetups.ts");
const { setLevel } = await import("./notify.ts");
const { readActivity } = await import("./activity.ts");

let db: Awaited<ReturnType<typeof createTestDb>>;
beforeAll(async () => void (db = await createTestDb()));
afterAll(() => db.drop());
beforeEach(async () => {
  await db.owner.query("TRUNCATE clubs, profiles, realtime_jobs CASCADE");
  await seedTestClubs(db.owner);
});

const page = (user: string, from: ActivityFrom | null = null) =>
  runAs(db.app, user, (tx) => readActivity(tx, from), SNAPSHOT);
const about = async (user: string) =>
  (await page(user)).items.map((item) => [
    item.kind,
    item.channelId,
    "row" in item ? item.row.body : (item.meetup?.title ?? null),
  ]);
const say = (user: string, conversationId: string, body: string) =>
  runAs(db.app, user, (tx) => sendMessage(tx, { conversationId, clientMsgId: newClientId(), body }));

const details = (days: number, title = "Long run") => ({
  ...{ title, place: "The bridge", measure: "8 km", timeZone: "UTC" },
  startsLocal: new Date(Date.now() + days * 24 * 3_600_000).toISOString().slice(0, 16),
});
/** Ann plans one in the open channel, and Cat is going. */
async function plan(title?: string) {
  const planned = await runAs(db.app, "ann", (tx) => planMeetup(tx, "open", details(3, title)));
  if (!planned || !("id" in planned)) throw new Error("No meet-up");
  await runAs(db.app, "cat", (tx) => setGoing(tx, planned.id, true));
  return planned.id;
}

describe("Activity", () => {
  it("has their mentions, replies in their threads and changes to their meet-ups, the newest first", async () => {
    await say("cat", "open", "who has a pump?");
    await say("ann", "open", "hi <@cat>");
    await reply(db, "ben", "who has a pump?", "me");
    const meetup = await plan();
    await runAs(db.app, "ann", (tx) => editMeetup(tx, meetup, details(4)));
    expect(await about("cat")).toEqual([
      ["meetup_changed", "open", "Long run"],
      ["reply", "open", "me"],
      ["mention", "open", "hi <@cat>"],
    ]);
    const [changed, answer] = (await page("cat")).items;
    const { startsLocal } = details(4);
    expect(changed).toMatchObject({ seen: false, meetup: { startsLocal, place: "The bridge", canceledReason: null } });
    expect(answer).toMatchObject({ row: { authorId: "ben", parentId: expect.any(String) } });
    // Whoever did it isn't told, and nor is anyone else.
    expect(await about("ann")).toEqual([]);
    expect(await about("ben")).toEqual([]);
    expect(await about("dan")).toEqual([]);
  });

  it("gives nothing to nobody", async () => {
    await say("ann", "open", "hi <@cat>");
    const client = await db.raw.connect();
    try {
      expect((await client.query("SELECT * FROM notifications")).rows).toEqual([]);
    } finally {
      client.release();
    }
  });

  it("loses a deleted message and a removed mention", async () => {
    const [gone, edited] = [await say("ann", "open", "one <@cat>"), await say("ann", "open", "two <@cat>")];
    expect(await about("cat")).toHaveLength(2);
    await runAs(db.app, "ann", (tx) => deleteMessage(tx, gone.id));
    expect(await about("cat")).toEqual([["mention", "open", "two <@cat>"]]);
    await runAs(db.app, "ann", (tx) => editMessage(tx, edited.id, "two"));
    expect(await about("cat")).toEqual([]);
  });

  it("loses everything of a private channel they were removed from, also if the rows were still there", async () => {
    await say("ann", "secret", "hi <@ben>");
    await say("ann", "open", "hello <@ben>");
    expect(await about("ben")).toHaveLength(2);
    const { rows: kept } = await db.owner.query("SELECT * FROM notifications WHERE conversation_id = 'secret'");
    await runAs(db.app, "ann", (tx) => removeFromChannel(tx, "secret", "ben"));
    expect(await about("ben")).toEqual([["mention", "open", "hello <@ben>"]]);
    // Access is asked again on every read, and doesn't rest on the clearing up.
    await db.owner.query(
      `INSERT INTO notifications (id, recipient_id, kind, conversation_id, message_id, seq)
         VALUES ($1, 'ben', 'mention', 'secret', $2, $3)`,
      [kept[0].id, kept[0].message_id, kept[0].seq],
    );
    expect(await about("ben")).toEqual([["mention", "open", "hello <@ben>"]]);
  });

  it("has nothing left for someone who left the club", async () => {
    await say("ann", "open", "hi <@cat>");
    await db.owner.query("DELETE FROM club_members WHERE club_id = 'run' AND profile_id = 'cat'");
    expect(await page("cat")).toEqual({ items: [], hasMore: false });
  });

  it("doesn't name a private channel they aren't in", async () => {
    await say("ann", "open", "<@cat> see <#secret>");
    const [item] = (await page("cat")).items;
    expect(item).toMatchObject({ row: { hiddenChannels: ["secret"] } });
  });

  it("goes on after the last one, also among those from the same moment", async () => {
    await db.owner.query(`
      INSERT INTO messages (id, conversation_id, seq, author_id, client_msg_id, body)
        SELECT 'x' || lpad(n::text, 2, '0'), 'open', n + 1, 'ann', uuidv7(), 'message ' || n FROM generate_series(1, 35) n;
      INSERT INTO notifications (id, recipient_id, kind, conversation_id, message_id, seq, created_at)
        SELECT 'n' || lpad(n::text, 2, '0'), 'cat', 'mention', 'open', 'x' || lpad(n::text, 2, '0'), n + 1, '2027-01-10'
        FROM generate_series(1, 35) n`);
    const first = await page("cat");
    expect(first.items).toHaveLength(ACTIVITY_PAGE);
    expect(first.hasMore).toBe(true);
    const second = await page("cat", first.items.at(-1)!);
    expect(second.hasMore).toBe(false);
    expect([...first.items, ...second.items].map(({ id }) => Number(id.slice(1)))).toEqual(
      Array.from({ length: 35 }, (_, index) => 35 - index),
    );
  });

  it("says that an earlier meet-up was canceled, without what it was", async () => {
    const meetup = await plan("Night swim");
    await runAs(db.app, "ann", (tx) => cancelMeetup(tx, meetup, "Storm"));
    expect((await page("cat")).items).toMatchObject([
      { kind: "meetup_canceled", seen: false, meetup: { title: "Night swim", canceledReason: "Storm" } },
    ]);
    await runAs(db.app, "ann", (tx) => planMeetup(tx, "open", details(5)));
    const { items } = await page("cat");
    expect(items).toMatchObject([{ kind: "meetup_canceled", meetup: null }]);
    await runAs(db.app, "cat", (tx) => seeMeetups(tx, "open", items[0]!.createdAt));
    expect((await page("cat")).items).toMatchObject([{ seen: true }]);
  });
});

it("counts every meet-up they have a row about, also two in one channel", async () => {
  for (const title of ["one", "two"]) {
    const meetup = await plan(title);
    await runAs(db.app, "ann", (tx) => cancelMeetup(tx, meetup, "Storm"));
  }
  const third = await plan("three");
  const news = async () => (await runAs(db.app, "cat", readMeetups)).get("open")?.newsRows;
  expect(await news()).toEqual({ all: 2, canceled: 2 });
  await runAs(db.app, "ann", (tx) => editMeetup(tx, third, details(4)));
  expect(await news()).toEqual({ all: 3, canceled: 2 });
  const { items } = await page("cat");
  expect(items).toHaveLength(3);
  await runAs(db.app, "cat", (tx) => seeMeetups(tx, "open", items[0]!.createdAt));
  expect(await news()).toBeUndefined();
});

it("counts the replies of a thread that are in Activity apart from those that came while it was muted", async () => {
  await say("cat", "open", "who has a pump?");
  await runAs(db.app, "cat", (tx) => setLevel(tx, "open", "muted"));
  await reply(db, "ben", "who has a pump?", "quietly");
  await reply(db, "ben", "who has a pump?", "for <@cat>");
  await runAs(db.app, "cat", (tx) => setLevel(tx, "open", "everything"));
  await reply(db, "ben", "who has a pump?", "aloud");
  const [open] = await runAs(db.app, "cat", (tx) => readUnread(tx, "open"));
  expect(open?.threads).toMatchObject([{ count: 3, mentions: 1, activity: 2 }]);
  expect(await about("cat")).toEqual([
    ["reply", "open", "aloud"],
    ["mention", "open", "for <@cat>"],
  ]);
});
