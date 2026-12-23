import { Readable } from "node:stream";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { removeFromChannel } from "../db/channels.ts";
import type { Tx } from "../db/client.ts";
import { deleteMessage, editMessage, readPage, readThread, sendMessage, SNAPSHOT } from "../db/messages.ts";
import { hashOf, planCard, readCardFiles, showCard, startPreview, sweepPreviews } from "../db/previews.ts";
import { readWindow } from "../db/search.ts";
import { createTestDb, newClientId, seedTestClubs, type TestDb } from "../db/testing.ts";
import { runAs } from "../db/with-user.ts";
import { gif, jpeg, png } from "../domain/image-testing.ts";
import { runDeletions } from "../storage/outbox.ts";
import { createTestStorage, type TestStorage } from "../storage/testing.ts";
import { type CardStorage, createCards } from "./cards.ts";
import { createFetcher } from "./fetch.ts";

let db: TestDb;
let storage: TestStorage;
beforeAll(async () => {
  [db, storage] = await Promise.all([createTestDb(), createTestStorage()]);
});
beforeEach(async () => {
  vi.stubEnv("LINK_PREVIEWS_ON", "true");
  await storage.empty();
  await db.owner.query("TRUNCATE profiles, clubs, realtime_jobs, storage_jobs, storage_traffic, link_previews CASCADE");
  await seedTestClubs(db.owner);
});
afterEach(() => void vi.unstubAllEnvs());
afterAll(async () => {
  await Promise.all([db.drop(), storage.drop()]);
});

const as =
  (user: string) =>
  <T>(work: (tx: Tx) => Promise<T>) =>
    runAs(db.app, user, work);

const RACE = "https://race.example/";
const IMAGE = jpeg(1200, 630);
const page = (title: string, image = "/i.jpg") =>
  `<title>${title}</title><meta property="og:description" content="Ten km"><meta property="og:site_name" content="Races"><meta property="og:image" content="${image}">`;

/** The real fetcher, with a DNS and a connector that never leave this process. `web` is all there is. */
function setUp(web: Record<string, string | Uint8Array> = {}, using: CardStorage | null = storage) {
  const sites: Record<string, string | Uint8Array> = {
    [RACE]: page("The race"),
    "https://race.example/i.jpg": IMAGE,
    "https://film.example/": page("The film"),
    "https://film.example/i.jpg": png(300, 300),
    ...web,
  };
  const fetched: string[] = [];
  let gate: Promise<unknown> = Promise.resolve();
  const fetchPreview = createFetcher({
    resolve: async () => ["93.184.216.34"],
    connect: async ({ url }) => {
      fetched.push(url.href);
      await gate;
      const found = sites[url.href];
      const headers = { "content-type": typeof found === "string" ? "text/html" : "image/jpeg" };
      return { status: found ? 200 : 404, headers, body: Readable.from(found ? [Buffer.from(found)] : []) };
    },
    log: () => {},
  });
  const waits: number[] = [];
  const addCard = createCards({
    fetchPreview,
    storage: using,
    ownHosts: ["usuals.example"],
    sleep: async (ms) => {
      waits.push(ms);
      // Enough for the others to get on with it.
      await new Promise((done) => setTimeout(done, 5));
    },
  });
  return {
    fetched,
    waits,
    sites,
    /** Holds every answer of the web until the result is called. */
    hold() {
      const { promise, resolve } = Promise.withResolvers<void>();
      gate = promise;
      return resolve;
    },
    add: (user: string, message: { id: string; body: string }) => addCard(as(user), message),
  };
}

const send = (user: string, body: string, conversationId = "open", parentId: string | null = null) =>
  as(user)((tx) => sendMessage(tx, { conversationId, clientMsgId: newClientId(), body, parentId }));
const rowOf = async (user: string, id: string, conversationId = "open") =>
  (await runAs(db.app, user, (tx) => readPage(tx, conversationId, null), SNAPSHOT)).rows.find((row) => row.id === id);
const cardOf = async (user: string, id: string) => (await rowOf(user, id))?.preview;
const filesOf = async (user: string, ids: string[]) => {
  const files = await as(user)((tx) => readCardFiles(tx, ids));
  return "refusal" in files ? files.refusal : files;
};
const count = async (table: string) => (await db.owner.query(`SELECT count(*)::int AS n FROM ${table}`)).rows[0].n;
const clean = async () => {
  await db.owner.query("UPDATE storage_jobs SET due_at = now() - interval '1 second', writable_until = NULL");
  await runDeletions(db.app, storage.remove);
};

const CARD = {
  id: expect.any(String),
  title: "The race",
  description: "Ten km",
  siteName: "Races",
  image: { width: 1200, height: 630 },
};

describe("a card", () => {
  it("reaches everyone who can see the message, in the channel, a window and a thread, and isn't an edit", async () => {
    const { add } = setUp();
    const sent = await send("ann", `see ${RACE}#start`);
    expect(await add("ann", sent)).toEqual({ channelId: "open", id: sent.id, seq: sent.seq });
    expect(await rowOf("cat", sent.id)).toMatchObject({ preview: CARD, rev: sent.rev + 1, edited: false });

    const reply = await send("ben", RACE, "open", sent.id);
    await add("ben", reply);
    const thread = await runAs(db.app, "cat", (tx) => readThread(tx, "open", sent.id), SNAPSHOT);
    expect([thread.parent, ...thread.replies].map(({ preview }) => preview?.title)).toEqual(["The race", "The race"]);
    const window = await runAs(db.app, "cat", (tx) => readWindow(tx, "open", null, { around: sent.id }), SNAPSHOT);
    expect(window.rows.find(({ id }) => id === sent.id)?.preview).toEqual(CARD);
  });

  it("has an image file of its own, for whoever sees the message", async () => {
    const { add } = setUp();
    const sent = await send("ann", RACE, "secret");
    await add("ann", sent);
    const { id } = (await rowOf("ben", sent.id, "secret"))!.preview!;
    const [file] = (await filesOf("ben", [id, "nothing"])) as { key: string; type: "image/jpeg" }[];
    expect(file!.key).toMatch(/^c\/secret\//);
    const response = await fetch(await storage.signGet(file!.key, file!.type));
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(IMAGE);
    expect(response.headers.get("content-type")).toBe("image/jpeg");
    expect((await fetch(storage.urlOf(file!.key))).status).toBe(403);
    // For anyone else it is as if there were no such card.
    for (const user of ["cat", "dan"]) expect(await filesOf(user, [id])).toEqual([]);
    await as("ann")((tx) => removeFromChannel(tx, "secret", "ben"));
    expect(await filesOf("ben", [id])).toEqual([]);
  });

  it("isn't there while previews are switched off", async () => {
    const { add } = setUp();
    const sent = await send("ann", RACE);
    await add("ann", sent);
    vi.stubEnv("LINK_PREVIEWS_ON", "");
    expect(await cardOf("ann", sent.id)).toBeUndefined();
  });

  it.each([
    ["no link", "hello"],
    ["a link to our own site", "https://usuals.example/app"],
    ["a page that isn't there", "https://race.example/gone"],
  ])("isn't made for %s", async (_what, body) => {
    const { add } = setUp();
    const sent = await send("ann", body);
    expect(await add("ann", sent)).toBeNull();
    expect(await rowOf("ann", sent.id)).toMatchObject({ rev: sent.rev, edited: false });
    expect(await cardOf("ann", sent.id)).toBeUndefined();
  });

  it("goes without an image that isn't one, is a GIF or would be huge", async () => {
    const { add, sites } = setUp();
    for (const [i, bad] of [gif(600, 400), png(20_000, 10), IMAGE.slice(0, 30), Buffer.from("<svg/>")].entries()) {
      sites[`https://${i}.example/`] = page("The race");
      sites[`https://${i}.example/i.jpg`] = bad;
      const sent = await send("ann", `https://${i}.example/`);
      await add("ann", sent);
      expect(await cardOf("ann", sent.id)).toEqual({ ...CARD, image: null });
    }
    expect(await storage.keys()).toEqual([]);
  });

  it("goes without its image when the storage is missing, fails or is full", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    onTestFinished(() => error.mockRestore());
    const broken = {
      write: () => Promise.reject(new Error("down")),
      copy: () => Promise.reject(new Error("down")),
    };
    const uncopied = { write: storage.write, copy: async () => false };
    for (const using of [null, broken, uncopied]) {
      await db.owner.query("TRUNCATE link_previews");
      const sent = await send("ann", RACE);
      await setUp({}, using).add("ann", sent);
      expect(await cardOf("ann", sent.id)).toEqual({ ...CARD, image: null });
    }
    await clean();
    await db.owner.query("TRUNCATE link_previews");
    await db.owner.query("INSERT INTO storage_jobs (key, bytes) SELECT 'old', 1000000000 FROM generate_series(1, 4)");
    const sent = await send("ann", RACE);
    await setUp().add("ann", sent);
    expect(await cardOf("ann", sent.id)).toEqual({ ...CARD, image: null });
  });
});

describe("one fetch for everyone", () => {
  it("is shared by ten who post a link at once", async () => {
    const { add, fetched, hold } = setUp();
    const release = hold();
    const sent = await Promise.all(Array.from({ length: 10 }, (_, i) => send(i % 2 ? "ann" : "ben", RACE)));
    const all = Promise.all(sent.map((message, i) => add(i % 2 ? "ann" : "ben", message)));
    await vi.waitFor(() => expect(fetched).toHaveLength(1));
    release();
    expect((await all).filter(Boolean)).toHaveLength(10);
    expect(fetched).toEqual([RACE, "https://race.example/i.jpg"]);
    for (const { id } of sent) expect(await cardOf("cat", id)).toEqual(CARD);
  });

  it("lasts 30 days, and a failure one hour", async () => {
    const { add, fetched, sites } = setUp();
    const share = async (url: string) => {
      const sent = await send("ann", url);
      await add("ann", sent);
      return cardOf("ann", sent.id);
    };
    const age = (by: string) =>
      db.owner.query(
        "UPDATE link_previews SET started_at = started_at - $1::interval, finished_at = finished_at - $1::interval",
        [by],
      );

    await share(RACE);
    sites[RACE] = page("The new race");
    await age("29 days");
    expect((await share(RACE))?.title).toBe("The race");
    await age("2 days");
    expect((await share(RACE))?.title).toBe("The new race");

    await db.owner.query("TRUNCATE link_previews");
    fetched.length = 0;
    const later = "https://later.example/";
    expect(await share(later)).toBeUndefined();
    sites[later] = page("There now", "");
    await age("59 minutes");
    expect(await share(later)).toBeUndefined();
    await age("2 minutes");
    expect((await share(later))?.title).toBe("There now");
    expect(fetched).toEqual([later, later]);
  });

  it("isn't blocked by a crash, and a result that comes late is dropped", async () => {
    const { add, fetched, hold } = setUp();
    const [first, second] = [await send("ann", RACE), await send("ben", RACE)];
    const release = hold();
    const slow = add("ann", first);
    await vi.waitFor(() => expect(fetched).toHaveLength(1));
    expect(await as("ben")((tx) => startPreview(tx, second.id, hashOf(RACE)))).toMatchObject({ step: "wait" });
    await db.owner.query("UPDATE link_previews SET started_at = started_at - interval '31 seconds'");
    const other = setUp({ [RACE]: page("From the second") });
    await other.add("ben", second);
    expect((await cardOf("cat", second.id))?.title).toBe("From the second");
    release();
    // It takes what the second one found.
    await slow;
    expect((await cardOf("cat", first.id))?.title).toBe("From the second");
  });

  it("can't be told from the time: a known link takes as long as it took at first", async () => {
    const { add } = setUp();
    await add("ann", await send("ann", RACE));
    await db.owner.query("UPDATE link_previews SET started_at = finished_at - interval '4 seconds'");
    const again = setUp();
    const sent = await send("dan", RACE, "films");
    await again.add("dan", sent);
    expect(again.fetched).toEqual([]);
    expect(again.waits).toHaveLength(1);
    expect(again.waits[0]).toBeGreaterThan(3000);
    expect(again.waits[0]).toBeLessThanOrEqual(4000);
  });

  it("can't be told from the limits: a known link counts as much as a new one", async () => {
    const { add } = setUp();
    const used = async (user: string) =>
      (await db.owner.query("SELECT bytes FROM photo_days WHERE profile_id = $1", [user])).rows[0]?.bytes;
    await add("ann", await send("ann", RACE));
    await add("dan", await send("dan", RACE, "films"));
    expect(await used("ann")).toBe(2 * IMAGE.length);
    expect(await used("dan")).toBe(2 * IMAGE.length);
    expect((await db.owner.query("SELECT profile_id FROM preview_requests ORDER BY 1")).rows).toEqual([
      { profile_id: "ann" },
      { profile_id: "dan" },
    ]);
  });

  it("shows nobody the cache, the address or when a card was made", async () => {
    await setUp().add("ann", await send("ann", RACE));
    const read = (query: string) =>
      as("ann")((tx) => tx.execute(query)).then(
        () => "read",
        (error) => String(error.cause),
      );
    for (const query of [
      "select * from link_previews",
      "select * from preview_requests",
      "select url_hash from message_previews",
      "select created_at from message_previews",
      "select image_key from message_previews",
    ])
      expect(await read(query), query).toContain("permission denied");
    expect(
      (await db.owner.query("SELECT * FROM link_previews")).rows.map((row) => JSON.stringify(row)).join(),
    ).not.toContain("race.example");
  });
});

describe("limits", () => {
  it("looks up 30 links an hour for each person", async () => {
    const start = async (user: string, i: number) => {
      const { id } = await send(user, `https://race.example/${i}`);
      return as(user)((tx) => startPreview(tx, id, hashOf(`https://race.example/${i}`)));
    };
    for (let i = 0; i < 30; i++) expect(await start("ann", i)).not.toBeNull();
    expect(await start("ann", 30)).toBeNull();
    // Not even one that is known, or they could tell which are.
    expect(await start("ann", 1)).toBeNull();
    expect(await start("ben", 30)).toMatchObject({ step: "fetch" });
    await db.owner.query("UPDATE preview_requests SET at = at - interval '61 minutes' WHERE profile_id = 'ann'");
    expect(await start("ann", 31)).toMatchObject({ step: "fetch" });
  });

  it("counts several at once one by one", async () => {
    const messages = await Promise.all(Array.from({ length: 40 }, (_, i) => send("ann", `https://race.example/${i}`)));
    const steps = await Promise.all(
      messages.map(({ id }, i) => as("ann")((tx) => startPreview(tx, id, hashOf(`https://race.example/${i}`)))),
    );
    expect(steps.filter(Boolean)).toHaveLength(30);
  });

  it("starts nothing for someone else's message, a deleted one or one in a channel they have left", async () => {
    const start = (user: string, id: string) => as(user)((tx) => startPreview(tx, id, hashOf(RACE)));
    const sent = await send("ben", RACE, "secret");
    for (const user of ["ann", "cat", "dan"]) expect(await start(user, sent.id)).toBeNull();
    await as("ann")((tx) => removeFromChannel(tx, "secret", "ben"));
    expect(await start("ben", sent.id)).toBeNull();
    const gone = await send("ann", RACE);
    await as("ann")((tx) => deleteMessage(tx, gone.id));
    expect(await start("ann", gone.id)).toBeNull();
    expect(await count("link_previews")).toBe(0);
  });

  it("counts the images as stored and as traffic", async () => {
    const sent = await send("ann", RACE);
    await setUp().add("ann", sent);
    const { id } = (await cardOf("ann", sent.id))!;
    expect((await db.owner.query("SELECT access.stored_bytes()::int AS n")).rows[0].n).toBe(2 * IMAGE.length);
    await filesOf("cat", [id]);
    expect((await db.owner.query("SELECT bytes::int FROM storage_traffic")).rows[0].bytes).toBe(IMAGE.length);
    await db.owner.query("UPDATE storage_traffic SET bytes = 3000000000");
    expect(await filesOf("cat", [id])).toBe("photos-paused");
  });
});

describe("a message that changes", () => {
  it("keeps its card with the same first link, and loses it with another or none", async () => {
    const { add } = setUp();
    const sent = await send("ann", RACE);
    await add("ann", sent);
    const before = await cardOf("ann", sent.id);
    const edit = (body: string) => as("ann")((tx) => editMessage(tx, sent.id, body));
    expect((await edit(`now at ${RACE}#start and https://film.example/`)).preview).toEqual(before);

    const edited = await edit("https://film.example/");
    expect(edited.preview).toBeUndefined();
    await add("ann", edited);
    expect(await cardOf("cat", sent.id)).toMatchObject({ title: "The film", image: { width: 300, height: 300 } });
    expect((await edit("neither")).preview).toBeUndefined();
    await clean();
    // Only what the next one to share those links will get.
    expect((await storage.keys()).every((key) => key.startsWith("links/"))).toBe(true);
  });

  it("can't lose its card to someone who isn't its author", async () => {
    const sent = await send("ann", RACE);
    await setUp().add("ann", sent);
    await expect(as("ben")((tx) => editMessage(tx, sent.id, "mine"))).rejects.toThrow();
    await db.app.transaction((tx) => tx.execute(`select access.keep_card('${sent.id}', null)`));
    await as("ben")((tx) => tx.execute(`select access.keep_card('${sent.id}', null)`));
    expect(await cardOf("ben", sent.id)).toEqual(CARD);
  });

  it("takes its card and the image along when it is deleted, also by an admin or with its channel", async () => {
    const { add } = setUp();
    for (const remove of [
      (id: string) => as("ann")((tx) => deleteMessage(tx, id)),
      (id: string) => as("ben")((tx) => deleteMessage(tx, id)),
      () => db.owner.query("DELETE FROM conversations WHERE id = 'open'"),
    ]) {
      const sent = await send("ann", RACE);
      await add("ann", sent);
      const { id } = (await cardOf("ann", sent.id))!;
      await remove(sent.id);
      expect(await count("message_previews")).toBe(0);
      expect(await filesOf("ann", [id])).toEqual([]);
      await clean();
      expect((await storage.keys()).filter((key) => key.startsWith("c/"))).toEqual([]);
    }
  });

  it("gets no card for a link it had before", async () => {
    const { add, fetched, hold } = setUp();
    for (const change of [
      (id: string) => as("ann")((tx) => editMessage(tx, id, "https://film.example/")),
      (id: string) => as("ann")((tx) => deleteMessage(tx, id)),
    ]) {
      await db.owner.query("TRUNCATE link_previews");
      fetched.length = 0;
      const release = hold();
      const sent = await send("ann", RACE);
      const adding = add("ann", sent);
      await vi.waitFor(() => expect(fetched).toHaveLength(1));
      await change(sent.id);
      release();
      expect(await adding).toBeNull();
      expect(await count("message_previews")).toBe(0);
    }
  });

  it("gets none when it changes while the image is copied, and no file is left", async () => {
    for (const change of [
      // The same link, too: then the edit makes the card.
      (id: string) => as("ann")((tx) => editMessage(tx, id, `${RACE} again`)),
      (id: string) => as("ann")((tx) => deleteMessage(tx, id)),
    ]) {
      const sent = await send("ann", RACE);
      const slow: CardStorage = {
        write: storage.write,
        async copy(from, to) {
          await change(sent.id);
          return storage.copy(from, to);
        },
      };
      expect(await setUp({}, slow).add("ann", sent)).toBeNull();
      expect(await cardOf("ann", sent.id)).toBeUndefined();
      const waiting = await db.owner.query("SELECT key FROM storage_jobs WHERE writable_until IS NOT NULL");
      expect(waiting.rows).toEqual([{ key: expect.stringMatching(/^c\/open\//) }]);
      await clean();
      expect((await storage.keys()).filter((key) => key.startsWith("c/"))).toEqual([]);
    }
  });

  it("shows one card when the same message is handled twice", async () => {
    const { add } = setUp();
    const sent = await send("ann", RACE);
    await add("ann", sent);
    expect(await add("ann", sent)).toBeNull();
    expect((await rowOf("ann", sent.id))!.rev).toBe(sent.rev + 1);
    await Promise.all([add("ann", sent), as("ann")((tx) => editMessage(tx, sent.id, `${RACE} again`))]);
    expect(await cardOf("ann", sent.id)).toEqual(CARD);
  });
});

describe("the sweep", () => {
  const sweep = () => sweepPreviews(db.app);

  it("forgets what nobody can use any more, and leaves the cards", async () => {
    const { add } = setUp();
    const sent = await send("ann", RACE);
    await add("ann", sent);
    await add("ann", await send("ann", "https://gone.example/"));
    await sweep();
    expect([await count("link_previews"), await count("preview_requests")]).toEqual([2, 2]);
    await db.owner.query("UPDATE preview_requests SET at = at - interval '61 minutes'");
    await db.owner.query("UPDATE link_previews SET started_at = started_at - interval '2 hours'");
    await sweep();
    expect([await count("link_previews"), await count("preview_requests")]).toEqual([1, 0]);
    await db.owner.query("UPDATE link_previews SET started_at = started_at - interval '30 days'");
    await sweep();
    await clean();
    expect(await count("link_previews")).toBe(0);
    expect(await cardOf("ann", sent.id)).toEqual(CARD);
    expect((await storage.keys()).map((key) => key.split("/")[0])).toEqual(["c"]);
  });

  it("drops an image after 90 days, and the card stays", async () => {
    const sent = await send("ann", RACE);
    await setUp().add("ann", sent);
    const { id } = (await cardOf("ann", sent.id))!;
    await db.owner.query("UPDATE message_previews SET created_at = created_at - interval '89 days'");
    await sweep();
    expect(await cardOf("ann", sent.id)).toEqual(CARD);
    await db.owner.query("UPDATE message_previews SET created_at = created_at - interval '2 days'");
    await sweep();
    expect(await cardOf("ann", sent.id)).toEqual({ ...CARD, image: null });
    expect(await filesOf("ann", [id])).toEqual([]);
    await clean();
    expect((await storage.keys()).filter((key) => key.startsWith("c/"))).toEqual([]);
  });

  it("ends a fetch and a card that a crash left halfway", async () => {
    const sent = await send("ann", RACE);
    const { add } = setUp();
    await add("ann", await send("ann", RACE));
    const step = await as("ann")((tx) => startPreview(tx, sent.id, hashOf(RACE)));
    const card = await as("ann")((tx) => planCard(tx, sent.id, RACE, (step as { preview: string }).preview));
    await as("ann")((tx) => startPreview(tx, sent.id, hashOf("https://film.example/")));
    await sweep();
    expect([await count("link_previews"), await count("message_previews")]).toEqual([2, 2]);
    await db.owner.query("UPDATE link_previews SET started_at = started_at - interval '11 minutes'");
    await db.owner.query("UPDATE message_previews SET created_at = created_at - interval '11 minutes'");
    await sweep();
    expect([await count("link_previews"), await count("message_previews")]).toEqual([1, 1]);
    expect(await as("ann")((tx) => showCard(tx, card!.card, true))).toBeNull();
  });
});
