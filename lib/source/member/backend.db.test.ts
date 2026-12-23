import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { readActivity } from "../../db/activity.ts";
import { addToChannel, createChannel, deleteChannel, editChannel, removeFromChannel } from "../../db/channels.ts";
import type { Tx } from "../../db/client.ts";
import { createClub, deleteClub, editClub, readClubs, resetInvite, removeFromClub, setRole } from "../../db/clubs.ts";
import {
  deleteMessage,
  editMessage,
  markRead,
  markThreadRead,
  NotAMember,
  readOlder,
  readPage,
  readThread,
  reactToMessage,
  readUnread,
  sendDirect,
  sendMessage,
  SNAPSHOT,
} from "../../db/messages.ts";
import { cancelMeetup, editMeetup, planMeetup, seeMeetups, setGoing } from "../../db/meetups.ts";
import { readQuietUntil, setClubMuted, setLevel, setQuietHours } from "../../db/notify.ts";
import { readCardFiles } from "../../db/previews.ts";
import { readWindow, searchMessages } from "../../db/search.ts";
import { searchWords } from "../../domain/search.ts";
import { claimUpload, finishUpload, planUpload, readPhotoFiles } from "../../db/photos.ts";
import { editProfile } from "../../db/profiles.ts";
import { seedClub } from "../../db/seed.ts";
import { createTestDb, newClientId, reply, seedTestClubs, type TestDb } from "../../db/testing.ts";
import { runAs } from "../../db/with-user.ts";
import type { Row } from "../../domain/chat.ts";
import type { ChosenPhoto, PlannedFile, Version } from "../../domain/photo.ts";
import { type BackendEvent, createChatSource, NoAccess, type WatchEvent } from "../chat-source.ts";
import { describeChatSource } from "../contract.ts";

vi.mock("server-only", () => ({}));

let db: TestDb;
beforeAll(async () => {
  db = await createTestDb();
});
afterAll(() => db.drop());
/** The previous test may still be saving a read position, and Postgres then stops one of the two. */
async function truncate() {
  const query = () => db.owner.query("TRUNCATE profiles, clubs, realtime_jobs CASCADE");
  await query().catch((error: { code?: string }) => {
    if (error.code !== "40P01") throw error;
    return query();
  });
}

beforeEach(async () => {
  await truncate();
  await seedTestClubs(db.owner);
});

/** The real queries under RLS. Only the network in between is missing, which the browser tests cover. */
describeChatSource("member", async () => {
  const listeners = new Set<(event: BackendEvent) => void>();
  const watchers = new Set<(event: WatchEvent) => void>();
  const tellWatchers = (event: WatchEvent) => watchers.forEach((listen) => listen(event));
  const tell = (event: BackendEvent) => listeners.forEach((listen) => listen(event));
  type Extra = { parentId?: string; photos?: ChosenPhoto[] };
  const send = (userId: string, conversationId: string, clientMsgId: string, body: string, extra: Extra = {}) =>
    runAs(db.app, userId, (tx) => sendMessage(tx, { conversationId, clientMsgId, body, ...extra }));

  /** What the storage would hold, by key. */
  const files = new Map<string, Blob>();
  async function store(userId: string, channelId: string, blobs: Record<Version, Blob>) {
    const planned = ({ type, size }: Blob) => ({ type, bytes: size }) as PlannedFile;
    const photo = { full: planned(blobs.full), preview: planned(blobs.preview) };
    const plan = await runAs(db.app, userId, (tx) => planUpload(tx, channelId, photo));
    if (!plan || "refusal" in plan) throw new NoAccess();
    const claim = await runAs(db.app, userId, (tx) => claimUpload(tx, plan.uploadId));
    if (!claim || !("full" in claim)) throw new NoAccess();
    files.set(claim.full.to, blobs.full).set(claim.preview.to, blobs.preview);
    const size = { width: 1200, height: 800 };
    const done = await runAs(db.app, userId, (tx) => finishUpload(tx, plan.uploadId, claim, size));
    if (!done || !("photo" in done)) throw new NoAccess();
    return done.photo;
  }

  const change = async <Change>(work: (tx: Tx) => Promise<Change | null>) => {
    const done = await runAs(db.app, "cat", work);
    if (!done) throw new NoAccess();
    return done as NonNullable<Change>;
  };
  const changed = (row: Row) => {
    tell({ type: "change", seq: row.seq });
    tellWatchers({ type: "changed" });
    return row;
  };

  return {
    async otherPlans(details) {
      await runAs(db.app, "ann", (tx) => planMeetup(tx, "open", details));
      tellWatchers({ type: "meetup" });
    },
    async otherReacts(body, emoji) {
      const { rows } = await db.owner.query("SELECT id FROM messages WHERE body = $1", [body]);
      changed(await runAs(db.app, "ann", (tx) => reactToMessage(tx, rows[0].id, emoji, true)));
    },
    source: createChatSource(
      {
        viewerId: "cat",
        photos: {
          upload: (channelId, photo) => store("cat", channelId, photo),
          async links(ids, version) {
            const found = await runAs(db.app, "cat", (tx) => readPhotoFiles(tx, ids, version));
            return "refusal" in found ? found : { links: found.map(({ id, key }) => ({ id, url: key })) };
          },
          download: async (key) => files.get(key)!,
        },
        clubs: {
          fetchHome: () => runAs(db.app, "cat", readClubs),
          create: async (details) => (await runAs(db.app, "cat", (tx) => createClub(tx, details)))!,
          async edit(clubId, details) {
            if (!(await runAs(db.app, "cat", (tx) => editClub(tx, clubId, details)))) throw new NoAccess();
          },
          async resetInvite(clubId) {
            if (!(await runAs(db.app, "cat", (tx) => resetInvite(tx, clubId)))) throw new NoAccess();
          },
          removeFromClub: (clubId, personId, resetLink) =>
            change((tx) => removeFromClub(tx, clubId, personId, resetLink)),
          setRole: (clubId, personId, role) => change((tx) => setRole(tx, clubId, personId, role)),
          deleteClub: (clubId) => change((tx) => deleteClub(tx, clubId)),
          createChannel: (clubId, { isPrivate, ...details }) =>
            change((tx) => createChannel(tx, clubId, details, isPrivate)),
          editChannel: (id, details) => change((tx) => editChannel(tx, id, details)),
          deleteChannel: (id) => change((tx) => deleteChannel(tx, id)),
          addToChannel: (id, personId) => change((tx) => addToChannel(tx, id, personId)),
          async sendDirect(clubId, message) {
            const sent = await runAs(db.app, "cat", (tx) => sendDirect(tx, { clubId, ...message })).catch(() => null);
            if (!sent) throw new NoAccess();
            return sent;
          },
          removeFromChannel: (id, personId) => change((tx) => removeFromChannel(tx, id, personId)),
          planMeetup: (id, details) => change((tx) => planMeetup(tx, id, details)),
          editMeetup: (id, details) => change((tx) => editMeetup(tx, id, details)),
          cancelMeetup: (id, reason) => change((tx) => cancelMeetup(tx, id, reason)),
          setGoing: (id, on) => change((tx) => setGoing(tx, id, on)),
          seeMeetups: (id, upTo) => runAs(db.app, "cat", (tx) => seeMeetups(tx, id, upTo)),
          editProfile: (details) => change((tx) => editProfile(tx, details)),
          setLevel: (id, level) => change((tx) => setLevel(tx, id, level)),
          setClubMuted: (clubId, on) => change((tx) => setClubMuted(tx, clubId, on)),
          setQuietHours: (hours) => change((tx) => setQuietHours(tx, hours)),
          fetchQuietUntil: (personId) => runAs(db.app, "cat", (tx) => readQuietUntil(tx, personId)),
        },
        fetchMessages: (id, after) =>
          runAs(db.app, "cat", (tx) => readPage(tx, id, after), SNAPSHOT).catch((error: unknown) => {
            throw error instanceof NotAMember ? new NoAccess() : error;
          }),
        fetchOlder: (id, before, from) =>
          runAs(db.app, "cat", (tx) => readOlder(tx, id, before, from), SNAPSHOT).catch((error: unknown) => {
            throw error instanceof NotAMember ? new NoAccess() : error;
          }),
        fetchThread: (id, threadId) =>
          runAs(db.app, "cat", (tx) => readThread(tx, id, threadId), SNAPSHOT).catch((error: unknown) => {
            throw error instanceof NotAMember ? new NoAccess() : error;
          }),
        fetchWindow: (id, threadId, at) =>
          runAs(db.app, "cat", (tx) => readWindow(tx, id, threadId ?? null, at), SNAPSHOT).catch((error: unknown) => {
            throw error instanceof NotAMember ? new NoAccess() : error;
          }),
        searchMessages: (clubId, text, from) =>
          runAs(
            db.app,
            "cat",
            (tx) => searchMessages(tx, "cat", { clubId, words: searchWords(text)!, from }),
            SNAPSHOT,
          ),
        fetchActivity: (from) => runAs(db.app, "cat", (tx) => readActivity(tx, from), SNAPSHOT),
        async fetchCardImages(ids) {
          const files = await runAs(db.app, "cat", (tx) => readCardFiles(tx, ids));
          return "refusal" in files ? [] : files.map(({ id, key }) => ({ id, url: `https://storage.example/${key}` }));
        },
        async markThreadRead(_id, threadId, seq) {
          await runAs(db.app, "cat", (tx) => markThreadRead(tx, threadId, seq));
        },
        send: ({ channelId, clientMsgId, body, ...extra }) => send("cat", channelId, clientMsgId, body, extra),
        edit: async ({ id, body }) => changed(await runAs(db.app, "cat", (tx) => editMessage(tx, id, body))),
        react: async ({ id, emoji, on }) => {
          const row = await runAs(db.app, "cat", (tx) => reactToMessage(tx, id, emoji, on)).catch((error: unknown) => {
            throw error instanceof NotAMember ? new NoAccess() : error;
          });
          return changed(row);
        },
        remove: async ({ id }) => changed(await runAs(db.app, "cat", (tx) => deleteMessage(tx, id))),
        connect(_id, listen) {
          listeners.add(listen);
          return () => listeners.delete(listen);
        },
        sendTyping() {},
        // Ably's part, which the live tests cover. The viewer is always there.
        watchPresence: (hear) => ({
          follow: (_clubIds, shown) => shown && hear(shown, new Map([["cat", "online"]])),
          stop() {},
        }),
        fetchUnread: () => runAs(db.app, "cat", (tx) => readUnread(tx)),
        async markRead(id, seq) {
          await runAs(db.app, "cat", (tx) => markRead(tx, id, seq));
        },
        watch(listen) {
          watchers.add(listen);
          return { follow() {}, stop: () => watchers.delete(listen) };
        },
      },
      await runAs(db.app, "cat", readClubs),
    ),
    channelId: "open",
    forbiddenId: "secret",
    async otherPosts(body, { silently = false, photo } = {}) {
      const blob = (text: string) => new Blob([text], { type: "image/jpeg" });
      const added = photo && (await store("ann", "open", { full: blob("full"), preview: blob("preview") }));
      const photos = added ? [{ id: added.id, description: photo }] : [];
      const row = await send("ann", "open", newClientId(), body, { photos });
      if (silently) return;
      tell({ type: "hint", seq: row.seq });
      tellWatchers({ type: "changed" });
    },
    async otherReplies(parent, body, { silently = false } = {}) {
      const seq = await reply(db, "ann", parent, body);
      if (silently) return;
      tell({ type: "hint", seq });
      tellWatchers({ type: "changed" });
    },
    async readThreadElsewhere(parent) {
      const { rows } = await db.owner.query("SELECT id FROM messages WHERE body = $1", [parent]);
      const moved = await runAs(db.app, "cat", (tx) => markThreadRead(tx, rows[0].id, 1e6));
      if (moved) tellWatchers({ type: "thread", threadId: rows[0].id, ...moved });
    },
    async mutesElsewhere() {
      await runAs(db.app, "cat", (tx) => setLevel(tx, "open", "muted"));
      tellWatchers({ type: "settings" });
    },
    async readElsewhere() {
      const seq = await runAs(db.app, "cat", (tx) => markRead(tx, "open", 1e6));
      if (seq !== null) tellWatchers({ type: "read", channelId: "open", seq });
    },
    resync() {
      tell({ type: "resync" });
      tellWatchers({ type: "changed" });
    },
  };
});

it("loads the club with only the channels the member has joined", async () => {
  const { clubs, people } = await runAs(db.app, "cat", readClubs);
  expect(clubs).toHaveLength(1);
  const club = clubs[0]!;
  expect(club).toMatchObject({ id: "run", channels: [{ id: "open", isPrivate: false, name: "open" }] });
  expect(club.channels[0]).toMatchObject({ memberIds: ["ann", "ben", "cat"] });
  // A public channel can be mentioned without being in it. The private one isn't there at all.
  expect(club.unjoined.map(({ id }) => id)).toEqual(["unjoined"]);
  expect(club.memberIds.toSorted()).toEqual(["ann", "ben", "cat"]);
  expect(people.map(({ id }) => id).toSorted()).toEqual(["ann", "ben", "cat"]);
});

it("keeps the clubs of someone in two of them apart", async () => {
  await db.owner.query(`
    INSERT INTO clubs (id, name, crest, color_pair, created_at) VALUES ('book', 'Book', 'book', 'petrol', now() + interval '1 hour');
    INSERT INTO club_members (club_id, profile_id, role) VALUES ('book', 'cat', 'member'), ('book', 'ann', 'owner');
    INSERT INTO conversations (id, club_id, kind, name) VALUES ('friday', 'book', 'public', 'friday'), ('board', 'book', 'private', 'board');
    INSERT INTO conversation_members (conversation_id, profile_id) VALUES ('friday', 'cat'), ('board', 'ann')`);
  const { clubs } = await runAs(db.app, "cat", readClubs);
  expect(clubs.map(({ id, channels }) => [id, channels.map((channel) => channel.id)])).toEqual([
    ["run", ["open"]],
    ["book", ["friday"]],
  ]);
  expect(clubs[1]!.memberIds.toSorted()).toEqual(["ann", "cat"]);
  expect(JSON.stringify(clubs)).not.toContain("board");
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
  const { clubs } = await runAs(db.app, "b", readClubs);
  const club = clubs[0]!;
  expect(club.channels.map(({ name }) => name)).toEqual(["thursday-run", "race-day"]);
  expect(club.memberIds).toHaveLength(14);
  const page = await runAs(db.app, "b", (tx) => readPage(tx, club.channels[0]!.id, null), SNAPSHOT);
  expect(page.rows.length).toBe(page.latestSeq);
  expect(page.rows.length).toBeGreaterThan(20);
  expect(Date.parse(page.rows.at(-1)!.createdAt)).toBeLessThanOrEqual(Date.now());
  expect(page.rows.some(({ body }) => /<[@#](u_|ch_|agent_)/.test(body))).toBe(false);
});
