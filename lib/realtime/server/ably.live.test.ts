import { createClient } from "@ably/pubsub-device";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, it, onTestFinished } from "vitest";
import { createTestDb, type TestDb } from "../../db/testing.ts";
import { onlyTestUsers, type TestUser } from "../testing.ts";
import { clubChannel, hintsChannel, liveChannel, userChannel } from "../contracts/channels.ts";
import { createAbly } from "./ably.ts";
import { runRevocations } from "./revocations.ts";
import { issueToken } from "./token.ts";

// The Ably app is shared, so every channel is unique to this run. The people are not: Ably counts them.
const run = randomUUID().slice(0, 8);
const [open, secret] = [`open-${run}`, `secret-${run}`];
const [club, other] = [`club-${run}`, `other-${run}`];
const [ann, ben] = ["test-ann", "test-ben"] satisfies [TestUser, TestUser];

let db: TestDb;
let ably: ReturnType<typeof createAbly>;

beforeAll(async () => {
  if (!process.env.ABLY_API_KEY) throw new Error("Set ABLY_API_KEY to run the live tests");
  ably = createAbly(process.env.ABLY_API_KEY);
  db = await createTestDb();
  // Both are in `open`, and only Ann is in `secret`.
  await db.owner.query(`
    INSERT INTO auth."user" (id, name, email) VALUES ('${ann}', 'Ann', 'a'), ('${ben}', 'Ben', 'b');
    INSERT INTO auth.session (id, token, user_id, expires_at)
      SELECT id, id, id, now() + interval '1 day' FROM auth."user";
    INSERT INTO clubs (id, name, crest, color_pair) VALUES ('${club}', 'Club', 'run', 'towpath'), ('${other}', 'Other', 'run', 'towpath');
    INSERT INTO club_members (club_id, profile_id, role) VALUES
      ('${club}', '${ann}', 'owner'), ('${club}', '${ben}', 'member'), ('${other}', '${ann}', 'owner');
    INSERT INTO conversations (id, club_id, kind, name) VALUES
      ('${open}', '${club}', 'public', 'open'), ('${secret}', '${club}', 'private', 'secret');
    INSERT INTO conversation_members (conversation_id, profile_id) VALUES
      ('${open}', '${ann}'), ('${open}', '${ben}'), ('${secret}', '${ann}');
  `);
});
afterAll(() => db?.drop());

/** Connects the way the browser does: a token from our own code, and a new one whenever Ably asks. */
function signIn(userId: TestUser) {
  const client = createClient({
    clientId: userId,
    disconnectedRetryTimeout: 2000,
    logLevel: 0,
    authCallback: (_params, done) => {
      issueToken(db.app, { id: userId, userId }, onlyTestUsers(ably.mint)).then(
        (token) =>
          token ? done(null, token) : done({ name: "", message: "Signed out", code: 40300, statusCode: 403 }, null),
        (error) => done(String(error), null),
      );
    },
  });
  onTestFinished(() => client.close());
  return client;
}
async function connect(userId: TestUser) {
  const client = signIn(userId);
  const hints: number[] = [];
  await client.channels.get(hintsChannel(open)).subscribe((message) => hints.push(message.data.seq));
  return { client, hints };
}
const publish = (seq: number) => ably.publishHint({ type: "message", channelId: open, id: "m", seq });

it("keeps a non-member out of a private channel, live events included", async () => {
  const { client } = await connect(ben);
  await expect(client.channels.get(hintsChannel(secret)).attach()).rejects.toMatchObject({ code: 40160 });
  await expect(client.channels.get(liveChannel(secret)).attach()).rejects.toMatchObject({ code: 40160 });
});

it("lets members share typing, but not forge a hint or someone else's name", async () => {
  const { client } = await connect(ben);
  await expect(client.channels.get(hintsChannel(open)).publish("hint", { seq: 99 })).rejects.toMatchObject({
    code: 40160,
  });
  await client.channels.get(liveChannel(open)).publish("typing", null);
  await expect(
    client.channels.get(liveChannel(open)).publish({ name: "typing", clientId: ann, data: null }),
  ).rejects.toThrow();
});

it("cuts someone off when they sign out, while the others keep receiving", async () => {
  const [a, b] = await Promise.all([connect(ann), connect(ben)]);
  await publish(1);
  await expect.poll(() => [a.hints, b.hints], { timeout: 5000 }).toEqual([[1], [1]]);

  await db.owner.query("DELETE FROM auth.session WHERE user_id = $1", [ann]);
  expect(await runRevocations(db.app, ably.revoke)).toEqual({ done: 1, failed: 0 });
  await expect.poll(() => a.client.connection.state, { timeout: 5000 }).not.toBe("connected");
  await publish(2);
  await expect.poll(() => b.hints, { timeout: 5000 }).toEqual([1, 2]);

  // Long enough for the client's own retry, which must not get back in.
  await expect.poll(() => a.client.connection.state, { timeout: 8000 }).toBe("failed");
  await publish(3);
  await expect.poll(() => b.hints, { timeout: 5000 }).toEqual([1, 2, 3]);
  expect(a.hints).toEqual([1]);
});

it("tells several people at once that their clubs changed, and cuts several off at once", async () => {
  // Ann signed out in the test before.
  await db.owner.query(
    `
    INSERT INTO auth.session (id, token, user_id, expires_at) VALUES ($1, $1, $1, now() + interval '1 day')
      ON CONFLICT DO NOTHING`,
    [ann],
  );
  const [a, b] = await Promise.all([connect(ann), connect(ben)]);
  const told: string[] = [];
  await Promise.all(
    [
      { client: a.client, id: ann },
      { client: b.client, id: ben },
    ].map(({ client, id }) => client.channels.get(userChannel(id)).subscribe("clubs", () => told.push(id))),
  );
  await ably.publishClubs([ann, ben]);
  await expect.poll(() => told.toSorted(), { timeout: 5000 }).toEqual([ann, ben].toSorted());

  // As leaving a channel does it: one job each, from the database's own trigger.
  await db.owner.query("DELETE FROM conversation_members WHERE conversation_id = $1", [open]);
  expect(await runRevocations(db.app, ably.revoke)).toEqual({ done: 2, failed: 0 });
  for (const { client } of [a, b]) {
    await expect.poll(() => client.channels.get(hintsChannel(open)).state, { timeout: 10_000 }).toBe("failed");
  }
});

it("shows who is around to the club only, and cuts off someone who had left its channels before", async () => {
  // Nobody is in a channel any more, as the test before left it.
  const client = signIn(ben);
  await expect(client.channels.get(clubChannel(other)).attach()).rejects.toMatchObject({ code: 40160 });
  const around = client.channels.get(clubChannel(club));
  await around.presence.enter({ away: false });
  expect((await around.presence.get()).map(({ clientId }) => clientId)).toEqual([ben]);
  await expect(around.publish("hint", null)).rejects.toMatchObject({ code: 40160 });
  await expect(around.presence.enterClient(ann)).rejects.toThrow();

  await db.owner.query("DELETE FROM club_members WHERE profile_id = $1", [ben]);
  expect(await runRevocations(db.app, ably.revoke)).toEqual({ done: 1, failed: 0 });
  await expect.poll(() => around.state, { timeout: 10_000 }).toBe("failed");
});
