import { createClient } from "@ably/pubsub-device";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, it, onTestFinished, vi } from "vitest";
import { createTestDb, type TestDb } from "../../db/testing.ts";
import { createAbly } from "../../realtime/server/ably.ts";
import { onlyTestUsers, type TestUser } from "../../realtime/testing.ts";
import { issueToken } from "../../realtime/server/token.ts";
import { clubChannel } from "../../realtime/contracts/channels.ts";
import type { BackendEvent } from "../chat-source.ts";
import type { Present } from "../presence.ts";
import { createLive } from "./live.ts";

const run = randomUUID().slice(0, 8);
// The channel is new in each run, the person is not: Ably counts them.
const [ann, ben] = ["test-ann", "test-ben"] satisfies [TestUser, TestUser];
const open = `open-${run}`;
const [club, later] = [`club-${run}`, `later-${run}`];

let db: TestDb;
let ably: ReturnType<typeof createAbly>;

beforeAll(async () => {
  if (!process.env.ABLY_API_KEY) throw new Error("Set ABLY_API_KEY to run the live tests");
  ably = createAbly(process.env.ABLY_API_KEY);
  vi.stubGlobal("window", new EventTarget());
  vi.stubGlobal("document", new EventTarget());
  vi.stubGlobal("navigator", { onLine: true });
  db = await createTestDb();
  await db.owner.query(`
    INSERT INTO auth."user" (id, name, email) VALUES ('${ann}', 'Ann', 'a'), ('${ben}', 'Ben', 'b');
    INSERT INTO auth.session (id, token, user_id, expires_at) VALUES
      ('s', 's', '${ann}', now() + interval '1 day'), ('b', 'b', '${ben}', now() + interval '1 day');
    INSERT INTO clubs (id, name, crest, color_pair) VALUES ('${club}', 'Club', 'run', 'towpath');
    INSERT INTO club_members (club_id, profile_id, role) VALUES ('${club}', '${ann}', 'owner'), ('${club}', '${ben}', 'member');
    INSERT INTO conversations (id, club_id, kind, name) VALUES ('${open}', '${club}', 'public', 'open');
  `);
});
afterAll(async () => {
  vi.unstubAllGlobals();
  await db?.drop();
});

it("hears everything in a channel that was opened while Ably was still refusing it", async () => {
  // Their token is older than their membership. The new one waits until the channel has been opened.
  let letThrough = () => {};
  const opened = new Promise<void>((resolve) => (letThrough = resolve));
  const getToken = vi.fn(async () => {
    if (getToken.mock.calls.length > 1) await opened;
    const token = await issueToken(db.app, { id: "s", userId: ann }, onlyTestUsers(ably.mint));
    if (!token) throw new Error("Signed out");
    return token;
  });
  const live = createLive(ann, { getToken });
  const watched: string[] = [];
  const watch = live.watch(({ type }) => watched.push(type));
  onTestFinished(() => watch.stop());
  await expect.poll(() => watched, { timeout: 10_000 }).toContain("clubs");

  await db.owner.query("INSERT INTO conversation_members (conversation_id, profile_id) VALUES ($1, $2)", [open, ann]);
  watch.follow([open]);
  // The refusal, and with it the request for a new token.
  await expect.poll(() => getToken.mock.calls.length, { timeout: 10_000 }).toBe(2);

  const heard: BackendEvent[] = [];
  onTestFinished(live.connect(open, (event) => heard.push(event)));
  letThrough();
  await expect.poll(() => heard, { timeout: 10_000 }).toContainEqual({ type: "resync" });
  await ably.publishHint({ type: "message", channelId: open, id: "m", seq: 7 });
  await expect.poll(() => heard, { timeout: 5000 }).toContainEqual({ type: "hint", seq: 7 });
});

/** One browser tab. */
function openTab() {
  const live = createLive(ann, {
    async getToken() {
      const token = await issueToken(db.app, { id: "s", userId: ann }, onlyTestUsers(ably.mint));
      if (!token) throw new Error("Signed out");
      return token;
    },
  });
  const heard: { clubId: string; present: Present }[] = [];
  const tab = live.watchPresence((clubId, present) => heard.push({ clubId, present }));
  onTestFinished(() => tab.stop());
  return { ...tab, heard, last: () => heard.at(-1) };
}
/** How many tabs Ably has in the club, as another member sees it. */
function watchClub(clubId: string) {
  const client = createClient({
    clientId: ben,
    authCallback: (_params, done) => {
      issueToken(db.app, { id: "b", userId: ben }, onlyTestUsers(ably.mint)).then(
        (token) => done(null, token),
        (error) => done(String(error), null),
      );
    },
  });
  onTestFinished(() => client.close());
  const { presence } = client.channels.get(clubChannel(clubId));
  return Object.assign(async () => (await presence.get()).length, { presence });
}

it("is in every club, hears only the one on screen, and gets into a club joined since", async () => {
  const tab = openTab();
  const inClub = watchClub(club);
  tab.follow([club], null);
  await expect.poll(inClub, { timeout: 10_000 }).toBe(1);
  expect(tab.heard).toEqual([]);

  tab.follow([club], club);
  await expect.poll(tab.last, { timeout: 10_000 }).toEqual({ clubId: club, present: new Map([[ann, "online"]]) });

  // Their token doesn't have this one yet.
  await db.owner.query(`
    INSERT INTO clubs (id, name, crest, color_pair) VALUES ('${later}', 'Later', 'run', 'towpath');
    INSERT INTO club_members (club_id, profile_id, role) VALUES
      ('${later}', '${ann}', 'owner'), ('${later}', '${ben}', 'member')`);
  tab.follow([club, later], later);
  const inLater = watchClub(later);
  await expect.poll(inLater, { timeout: 10_000 }).toBe(1);
  await expect.poll(() => tab.last()?.clubId, { timeout: 10_000 }).toBe(later);

  // And hears of others in there, coming and changing.
  await inLater.presence.enter({ away: false });
  await expect.poll(() => tab.last()?.present.get(ben), { timeout: 5000 }).toBe("online");
  await inLater.presence.update({ away: true });
  await expect.poll(() => tab.last()?.present.get(ben), { timeout: 5000 }).toBe("away");

  const second = openTab();
  second.follow([club], null);
  await expect.poll(inClub, { timeout: 10_000 }).toBe(2);
  second.stop();
  await expect.poll(inClub, { timeout: 10_000 }).toBe(1);
  tab.follow([later], later);
  await expect.poll(inClub, { timeout: 10_000 }).toBe(0);
});
