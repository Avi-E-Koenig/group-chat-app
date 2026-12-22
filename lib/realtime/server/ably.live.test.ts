import { createClient } from "@ably/pubsub-device";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, it, onTestFinished } from "vitest";
import { createTestDb, type TestDb } from "../../db/testing.ts";
import { hintsChannel, liveChannel } from "../contracts/channels.ts";
import { createAbly } from "./ably.ts";
import { runRevocations } from "./revocations.ts";
import { issueToken } from "./token.ts";

// The Ably app is shared, so every id is unique to this run.
const run = randomUUID().slice(0, 8);
const [ann, ben, open, secret] = ["ann", "ben", "open", "secret"].map((name) => `${name}-${run}`) as [
  string,
  string,
  string,
  string,
];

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
    INSERT INTO clubs (id, name, crest, color_pair) VALUES ('club', 'Club', 'run', 'towpath');
    INSERT INTO club_members (club_id, profile_id, role) VALUES ('club', '${ann}', 'owner'), ('club', '${ben}', 'member');
    INSERT INTO conversations (id, club_id, kind, name) VALUES
      ('${open}', 'club', 'public', 'open'), ('${secret}', 'club', 'private', 'secret');
    INSERT INTO conversation_members (conversation_id, profile_id) VALUES
      ('${open}', '${ann}'), ('${open}', '${ben}'), ('${secret}', '${ann}');
  `);
});
afterAll(() => db?.drop());

/** Connects the way the browser does: a token from our own code, and a new one whenever Ably asks. */
async function connect(userId: string) {
  const client = createClient({
    clientId: userId,
    disconnectedRetryTimeout: 2000,
    logLevel: 0,
    authCallback: (_params, done) => {
      issueToken(db.app, { id: userId, userId }, ably.mint).then(
        (token) =>
          token ? done(null, token) : done({ name: "", message: "Signed out", code: 40300, statusCode: 403 }, null),
        (error) => done(String(error), null),
      );
    },
  });
  onTestFinished(() => client.close());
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
  expect(await runRevocations(db.app, ably.revoke)).toEqual({ done: 1, failed: false });
  await expect.poll(() => a.client.connection.state, { timeout: 5000 }).not.toBe("connected");
  await publish(2);
  await expect.poll(() => b.hints, { timeout: 5000 }).toEqual([1, 2]);

  // Long enough for the client's own retry, which must not get back in.
  await expect.poll(() => a.client.connection.state, { timeout: 8000 }).toBe("failed");
  await publish(3);
  await expect.poll(() => b.hints, { timeout: 5000 }).toEqual([1, 2, 3]);
  expect(a.hints).toEqual([1]);
});
