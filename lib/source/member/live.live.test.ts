import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, it, onTestFinished, vi } from "vitest";
import { createTestDb, type TestDb } from "../../db/testing.ts";
import { createAbly } from "../../realtime/server/ably.ts";
import { onlyTestUsers, type TestUser } from "../../realtime/testing.ts";
import { issueToken } from "../../realtime/server/token.ts";
import type { BackendEvent } from "../chat-source.ts";
import { createLive } from "./live.ts";

const run = randomUUID().slice(0, 8);
// The channel is new in each run, the person is not: Ably counts them.
const ann: TestUser = "test-ann";
const open = `open-${run}`;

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
    INSERT INTO auth."user" (id, name, email) VALUES ('${ann}', 'Ann', 'a');
    INSERT INTO auth.session (id, token, user_id, expires_at) VALUES ('s', 's', '${ann}', now() + interval '1 day');
    INSERT INTO clubs (id, name, crest, color_pair) VALUES ('club', 'Club', 'run', 'towpath');
    INSERT INTO club_members (club_id, profile_id, role) VALUES ('club', '${ann}', 'owner');
    INSERT INTO conversations (id, club_id, kind, name) VALUES ('${open}', 'club', 'public', 'open');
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
  await expect.poll(() => heard, { timeout: 10_000 }).toContainEqual({ type: "online", ids: [ann] });
  await ably.publishHint({ type: "message", channelId: open, id: "m", seq: 7 });
  await expect.poll(() => heard, { timeout: 5000 }).toContainEqual({ type: "hint", seq: 7 });
});
