import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { fits, searchWords, wantedIn } from "../domain/search.ts";

vi.mock("server-only", () => ({}));
const { createTestDb, reply, seedTestClubs } = await import("./testing.ts");
const { runAs } = await import("./with-user.ts");
const { NotAMember, SNAPSHOT } = await import("./messages.ts");
const { readWindow, searchMessages } = await import("./search.ts");

let db: Awaited<ReturnType<typeof createTestDb>>;
beforeAll(async () => void (db = await createTestDb()));
afterAll(() => db.drop());
beforeEach(async () => {
  await db.owner.query("TRUNCATE clubs, profiles, realtime_jobs CASCADE");
  await seedTestClubs(db.owner);
});

const find = async (user: string, text: string, clubId = "run") => {
  const search = { clubId, words: searchWords(text)!, from: null };
  const { hits } = await runAs(db.app, user, (tx) => searchMessages(tx, user, search), SNAPSHOT);
  return hits.map(({ row }) => row.body).sort();
};
const say = (id: string, conversation: string, body: string) =>
  db.owner.query(
    `INSERT INTO messages (id, conversation_id, seq, author_id, client_msg_id, body)
       VALUES ($1, $2, (SELECT max(seq) + 1 FROM messages WHERE conversation_id = $2), 'ann', uuidv7(), $3)`,
    [id, conversation, body],
  );
/** The function itself, as the app could call it. */
const ids = async (user: string | null, word: string, club = "run", most = 20) => {
  const client = await db.raw.connect();
  try {
    await client.query("BEGIN");
    if (user) await client.query("SELECT set_config('app.user_id', $1, true)", [user]);
    const { rows } = await client.query(
      "SELECT * FROM access.search_messages($1, $2::tsquery, $2::tsquery, NULL, NULL, $3)",
      [club, word, most],
    );
    return rows;
  } finally {
    await client.query("ROLLBACK");
    client.release();
  }
};

describe("searching a club", () => {
  it("looks only where they are: channels they joined, private ones and direct messages", async () => {
    expect(await find("ann", "in")).toEqual(["in dm", "in open", "in secret", "in unjoined"]);
    expect(await find("ben", "in")).toEqual(["in dm", "in open", "in secret"]);
    expect(await find("cat", "in")).toEqual(["in open"]);
    expect(await find("cat", "secret")).toEqual([]);
  });

  it("gives an outsider the same as someone who asks for a club that isn't there", async () => {
    expect(await find("dan", "in")).toEqual([]);
    expect(await find("dan", "in", "nothing")).toEqual([]);
    expect(await find("dan", "in", "film")).toEqual(["in films"]);
  });

  it("gives an admin nothing that isn't theirs", async () => {
    await db.owner.query("DELETE FROM conversation_members WHERE conversation_id = 'secret' AND profile_id = 'ben'");
    expect(await find("ben", "secret")).toEqual([]);
  });

  it("stops the moment they have left the channel or the club", async () => {
    await db.owner.query("DELETE FROM conversation_members WHERE conversation_id = 'open' AND profile_id = 'cat'");
    expect(await find("cat", "in")).toEqual([]);
    await db.owner.query("DELETE FROM club_members WHERE club_id = 'run' AND profile_id = 'ben'");
    expect(await find("ben", "in")).toEqual([]);
  });

  it("finds a mention by a name only while they can see that name", async () => {
    await say("to-secret", "open", "look in <#secret>");
    await say("to-ben", "open", "ask <@ben>");
    expect(await find("ben", "look secret")).toEqual(["look in <#secret>"]);
    expect(await find("cat", "look secret")).toEqual([]);
    expect(await find("cat", "look")).toHaveLength(1);
    expect(await find("cat", "ben")).toEqual(["ask <@ben>"]);
    await db.owner.query("DELETE FROM club_members WHERE club_id = 'run' AND profile_id = 'ben'");
    expect(await find("cat", "ben")).toEqual([]);
  });

  it("knows nobody by name in a direct message that the other has left, even when they are back", async () => {
    await say("dm-2", "dm", "well <@ben>");
    await say("open-2", "open", "well <@ben>");
    expect(await find("ann", "well ben")).toHaveLength(2);
    await db.owner.query("DELETE FROM conversation_members WHERE conversation_id = 'dm' AND profile_id = 'ben'");
    expect(await find("ann", "well ben")).toHaveLength(1);
    expect(await find("ann", "well")).toHaveLength(2);
  });

  it("finds nothing that was deleted", async () => {
    await db.owner.query("UPDATE messages SET deleted_at = now(), body = '' WHERE id = 'm_open'");
    expect(await find("cat", "in")).toEqual([]);
  });
});

describe("access.search_messages", () => {
  it("returns ids and nothing else, and none without a user", async () => {
    expect(await ids("cat", "'in'")).toEqual([{ search_messages: "m_open" }]);
    expect(await ids("dan", "'in'")).toEqual([]);
    expect(await ids(null, "'in'")).toEqual([]);
  });

  it("never returns more than a hundred", async () => {
    await db.owner.query(`INSERT INTO messages (id, conversation_id, seq, author_id, client_msg_id, body)
      SELECT 'n' || n, 'open', n + 1, 'ann', uuidv7(), 'again' FROM generate_series(1, 150) n`);
    expect(await ids("cat", "'again'", "run", 100_000)).toHaveLength(100);
  });

  it("splits text as the page does", async () => {
    const text = "Café 10k İstanbul ٣ ﬁne 走る हिन्दी don't <@ann> <#open> <@no way> snake_case";
    const { rows } = await db.owner.query(
      "SELECT array(SELECT unnest(tsvector_to_array(access.search_words($1)))) AS words",
      [text],
    );
    const plain = rows[0].words.filter((word: string) => !/^[@#]/.test(word)).sort();
    // One at a time, because a search has a limit of ten.
    const ours = text
      .replace(/<[@#]\w+>/g, "")
      .split(" ")
      .flatMap((part) => searchWords(part)!);
    expect(plain).toEqual([...new Set(ours)].sort());
    expect(rows[0].words).toEqual(expect.arrayContaining(["@ann", "#open"]));
  });
});

describe("a word", () => {
  it.each([
    "ΟΔΟΣ οδος οδοσ ΟΣΑ Σ ς ΌΣΟΣ",
    "Straße STRASSE STRAẞE",
    "İstanbul Istanbul ISPARTA ısparta i\u0307zmir",
    "Zoe\u0308 ZOË q\u0303uit A\u030Angstro\u0308m \u1E9B\u0323",
    "ΐ ﬁne ǅ ᾳ Ω Ω 𐐀 𝐀bc ٣٤ हिन्दी",
    `${"Σ".repeat(70)} ${"İ".repeat(40)}`,
  ])("is folded the same in SQL and in TypeScript: %s", async (text) => {
    const { rows } = await db.owner.query("SELECT tsvector_to_array(access.search_words($1)) AS words", [text]);
    // One at a time, as a search has at most ten. Longer ones are cut in a message, and refused in a search.
    const ours = text.split(" ").flatMap((part) => searchWords(part) ?? []);
    const theirs = rows[0].words.filter((word: string) => [...word].length < 64);
    expect(theirs.sort()).toEqual([...new Set(ours)].sort());
    for (const part of text.split(" ").slice(0, 10)) {
      const words = searchWords(part);
      if (words) expect(fits(text, wantedIn(words, [], []))).toBe(true);
    }
  });

  it("is found while it is being typed, also when it ends in a sigma so far", async () => {
    await say("greek", "open", "ΟΣΑ λέει ο δρόμος");
    for (const text of ["ΟΣ", "ος", "οσ", "οσα", "ΔΡΌΜΟΣ", "δρόμοσ"]) {
      expect(await find("cat", text), text).toEqual(["ΟΣΑ λέει ο δρόμος"]);
    }
  });
});

describe("a window", () => {
  const around = (user: string, conversation: string, id: string, thread: string | null = null) =>
    runAs(db.app, user, (tx) => readWindow(tx, conversation, thread, { around: id }), SNAPSHOT);

  it("opens for members only, and refuses everything else in the same way", async () => {
    await reply(db, "ben", "in secret", "hush");
    const { rows } = await db.owner.query("SELECT id FROM messages WHERE body = 'hush'");
    const hush = rows[0].id as string;
    expect((await around("ben", "secret", "m_secret")).rows.map(({ body }) => body)).toEqual(["in secret"]);
    expect((await around("ben", "secret", hush, "m_secret")).rows.map(({ body }) => body)).toEqual([
      "in secret",
      "hush",
    ]);
    expect((await around("ben", "dm", "m_dm")).rows).toHaveLength(1);
    await db.owner.query("DELETE FROM conversation_members WHERE conversation_id = 'open' AND profile_id = 'cat'");
    for (const [user, conversation, id, thread] of [
      ["cat", "secret", "m_secret"],
      ["cat", "secret", hush, "m_secret"],
      ["cat", "dm", "m_dm"],
      ["cat", "open", "m_open"],
      ["dan", "open", "m_open"],
      ["ben", "open", "m_secret"],
      ["ben", "open", "nothing"],
      ["ben", "nothing", "m_open"],
    ] as const) {
      await expect(around(user, conversation, id, thread ?? null)).rejects.toThrow(NotAMember);
    }
  });
});

describe("speed", () => {
  it("answers within half a second over 50,000 messages, through the index", async () => {
    await db.owner.query(`INSERT INTO messages (id, conversation_id, seq, author_id, client_msg_id, body, created_at)
      SELECT 'n' || n, (ARRAY['open', 'secret', 'dm', 'unjoined'])[n % 4 + 1], n + 1, 'ann', uuidv7(),
        'the ' || md5(n::text) || ' of the ' || md5((n * 7)::text) || CASE WHEN n % 5000 = 0 THEN ' marathon' ELSE '' END,
        now() - n * interval '1 minute'
      FROM generate_series(1, 50000) n`);
    await db.owner.query("ANALYZE messages");
    for (const [text, count] of [
      ["marathon", 10],
      ["the", 20],
      ["t", 20],
    ] as const) {
      const start = performance.now();
      expect(await find("ann", text)).toHaveLength(count);
      expect(performance.now() - start, text).toBeLessThan(500);
    }

    // The plan inside a function doesn't show in EXPLAIN, so count what the index was used for.
    const { rows } = await db.owner.query(`EXPLAIN SELECT id FROM messages
      WHERE deleted_at IS NULL AND access.search_words(body) @@ '''marathon'':*'::tsquery`);
    expect(rows.map((row) => row["QUERY PLAN"]).join("\n")).toContain("messages_by_word");
    const used = async () =>
      Number(
        (await db.owner.query("SELECT idx_scan FROM pg_stat_user_indexes WHERE indexrelname = 'messages_by_word'"))
          .rows[0].idx_scan,
      );
    const before = await used();
    await ids("ann", "'marathon':*");
    await expect.poll(used, { timeout: 5000 }).toBeGreaterThan(before);
  }, 60_000);
});
