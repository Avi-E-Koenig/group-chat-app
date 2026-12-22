import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { readClub } from "../../db/clubs.ts";
import { NotAMember, readOlder, readPage, sendMessage, SNAPSHOT } from "../../db/messages.ts";
import { seedClub } from "../../db/seed.ts";
import { createTestDb, newClientId, seedTestClubs, type TestDb } from "../../db/testing.ts";
import { runAs } from "../../db/with-user.ts";
import { type BackendEvent, createChatSource, NoAccess } from "../chat-source.ts";
import { describeChatSource } from "../contract.ts";

vi.mock("server-only", () => ({}));

let db: TestDb;
beforeAll(async () => {
  db = await createTestDb();
});
afterAll(() => db.drop());
beforeEach(async () => {
  await db.owner.query("TRUNCATE profiles, clubs, realtime_jobs CASCADE");
  await seedTestClubs(db.owner);
});

/** The real queries under RLS. Only the network in between is missing, which the browser tests cover. */
describeChatSource("member", async () => {
  const listeners = new Set<(event: BackendEvent) => void>();
  const tell = (event: BackendEvent) => listeners.forEach((listen) => listen(event));
  const send = (userId: string, conversationId: string, clientMsgId: string, body: string) =>
    runAs(db.app, userId, (tx) => sendMessage(tx, { conversationId, clientMsgId, body }));

  return {
    source: createChatSource({
      viewerId: "cat",
      fetchMessages: (id, after) =>
        runAs(db.app, "cat", (tx) => readPage(tx, id, after), SNAPSHOT).catch((error: unknown) => {
          throw error instanceof NotAMember ? new NoAccess() : error;
        }),
      fetchOlder: (id, before) =>
        runAs(db.app, "cat", (tx) => readOlder(tx, id, before), SNAPSHOT).catch((error: unknown) => {
          throw error instanceof NotAMember ? new NoAccess() : error;
        }),
      send: ({ channelId, clientMsgId, body }) => send("cat", channelId, clientMsgId, body),
      connect(_id, listen) {
        listeners.add(listen);
        return () => listeners.delete(listen);
      },
      sendTyping() {},
    }),
    channelId: "open",
    forbiddenId: "secret",
    async otherPosts(body, { silently = false } = {}) {
      const row = await send("ann", "open", newClientId(), body);
      if (!silently) tell({ type: "hint", seq: row.seq });
    },
    resync: () => tell({ type: "resync" }),
  };
});

it("loads the club with only the channels the member has joined", async () => {
  const home = await runAs(db.app, "cat", readClub);
  expect(home?.club).toMatchObject({ id: "run", channels: [{ id: "open", isPrivate: false, name: "open" }] });
  expect(home?.club.memberIds.toSorted()).toEqual(["ann", "ben", "cat"]);
  expect(home?.people.map(({ id }) => id).toSorted()).toEqual(["ann", "ben", "cat"]);
});

it("seeds the sample club once, and lets new people in on a second run", async () => {
  await db.owner.query("TRUNCATE profiles, clubs CASCADE");
  await db.owner.query("INSERT INTO profiles (id, display_name, avatar_seed) VALUES ('a', 'A', 'a'), ('b', 'B', 'b')");
  const client = await db.owner.connect();
  try {
    await seedClub(client, ["a"]);
    await seedClub(client, ["a", "b"]);
  } finally {
    client.release();
  }
  const home = await runAs(db.app, "b", readClub);
  expect(home?.club.channels.map(({ name }) => name)).toEqual(["thursday-run", "race-day"]);
  expect(home?.club.memberIds).toHaveLength(14);
  const page = await runAs(db.app, "b", (tx) => readPage(tx, home!.club.channels[0]!.id, null), SNAPSHOT);
  expect(page.rows.length).toBe(page.latestSeq);
  expect(page.rows.length).toBeGreaterThan(20);
  expect(Date.parse(page.rows.at(-1)!.createdAt)).toBeLessThanOrEqual(Date.now());
  expect(page.rows.some(({ body }) => /<[@#](u_|ch_|agent_)/.test(body))).toBe(false);
});
