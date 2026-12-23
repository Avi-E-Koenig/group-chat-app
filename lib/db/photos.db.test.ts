import { sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { ChosenPhoto, PlannedPhoto } from "../domain/photo.ts";
import { deleteChannel, removeFromChannel } from "./channels.ts";
import { deleteClub, removeFromClub } from "./clubs.ts";
import { deleteMessage, editMessage, NotAMember, readPage, readThread, sendMessage, SNAPSHOT } from "./messages.ts";
import {
  type Claim,
  claimUpload,
  finishStorageJobs,
  finishUpload,
  giveUpUpload,
  nextStorageJobs,
  planUpload,
  readPhotoFiles,
  sweepPhotos,
} from "./photos.ts";
import { attachments, photoDays, storageJobs, storageTraffic, uploads } from "./schema.ts";
import { readWindow } from "./search.ts";
import { createTestDb, newClientId, seedTestClubs, type TestDb } from "./testing.ts";
import { runAs } from "./with-user.ts";

let db: TestDb;
beforeAll(async () => {
  db = await createTestDb();
});
beforeEach(async () => {
  await db.owner.query("TRUNCATE profiles, clubs, realtime_jobs, storage_jobs, storage_traffic CASCADE");
  // Ann (owner), Ben (admin) and Cat are in `open`, Ann and Ben in `secret` and in `dm`. Dan is in another club.
  await seedTestClubs(db.owner);
});
afterAll(() => db.drop());

const PHOTO: PlannedPhoto = { full: { type: "image/jpeg", bytes: 900 }, preview: { type: "image/webp", bytes: 100 } };
const MB = 1024 * 1024;
const sized = (full: number, preview = 1): PlannedPhoto => ({
  full: { type: "image/jpeg", bytes: full },
  preview: { type: "image/jpeg", bytes: preview },
});

const plan = (user: string, channel = "open", photo = PHOTO) =>
  runAs(db.app, user, (tx) => planUpload(tx, channel, photo));
const claim = (user: string, id: string) => runAs(db.app, user, (tx) => claimUpload(tx, id));
const finish = (user: string, id: string, held: Claim) =>
  runAs(db.app, user, (tx) => finishUpload(tx, id, held, { width: 2048, height: 1365 }));
const files = (user: string, ids: string[], version: "full" | "preview" = "preview") =>
  runAs(db.app, user, (tx) => readPhotoFiles(tx, ids, version));
const leave = (user: string, channel = "open") => runAs(db.app, user, (tx) => removeFromChannel(tx, channel, user));

async function planned(user: string, channel = "open", photo = PHOTO): Promise<string> {
  const answer = await plan(user, channel, photo);
  if (!answer || "refusal" in answer) throw new Error("Not planned");
  return answer.uploadId;
}
async function claimed(user: string, id: string): Promise<Claim> {
  const answer = await claim(user, id);
  if (!answer || !("full" in answer)) throw new Error("Not claimed");
  return answer;
}
async function checked(user: string, channel = "open", photo = PHOTO): Promise<string> {
  const id = await planned(user, channel, photo);
  expect(await finish(user, id, await claimed(user, id))).toHaveProperty("photo.id", id);
  return id;
}
/** As sending will do it. */
const attach = (id: string, message: string, position = 0) =>
  db.owner.query("UPDATE attachments SET message_id = $2, position = $3 WHERE id = $1", [id, message, position]);
async function sent(user: string, channel = "open", position = 0): Promise<string> {
  const id = await checked(user, channel);
  await attach(id, `m_${channel}`, position);
  return id;
}
const count = async (table: string) => (await db.owner.query(`SELECT FROM ${table}`)).rowCount;
const jobs = async () =>
  (await db.owner.query("SELECT key, bytes, writable_until IS NOT NULL AS twice FROM storage_jobs ORDER BY key")).rows;
const age = (table: string, interval: string) =>
  db.owner.query(`UPDATE ${table} SET created_at = created_at - $1::interval`, [interval]);
const storedBytes = async () => Number((await db.owner.query("SELECT access.stored_bytes() AS sum")).rows[0].sum);
const traffic = async () => (await db.owner.query("SELECT bytes::int FROM storage_traffic")).rows[0]?.bytes;

describe("asking to upload", () => {
  it("answers only those who can write there", async () => {
    expect(await plan("ann", "secret")).toEqual({
      uploadId: expect.any(String),
      incoming: { full: expect.stringMatching(/^incoming\//), preview: expect.stringMatching(/^incoming\//) },
    });
    for (const [user, channel] of [
      ["cat", "secret"],
      ["cat", "unjoined"],
      ["cat", "no-such"],
      ["dan", "open"],
    ] as const)
      expect(await plan(user, channel), `${user} ${channel}`).toBeNull();
    await leave("cat");
    expect(await plan("cat")).toBeNull();
    // A direct message that the other one has left.
    expect(await plan("ann", "dm")).not.toBeNull();
    await runAs(db.app, "ben", (tx) => removeFromClub(tx, "run", "ben", false));
    expect(await plan("ann", "dm")).toBeNull();
    const nobody = "SELECT * FROM access.plan_upload('open', 'image/jpeg', 1, 'image/jpeg', 1)";
    expect((await db.raw.query(nobody)).rows).toEqual([]);
  });

  it("doesn't wait for a lock, which would show that the channel exists", async () => {
    const holder = await db.owner.connect();
    try {
      await holder.query("BEGIN");
      await holder.query("SELECT FROM conversations FOR UPDATE");
      expect(await plan("cat", "secret")).toBeNull();
    } finally {
      await holder.query("ROLLBACK");
      holder.release();
    }
  });

  it("refuses what the server should have refused already", async () => {
    const svg = { full: { type: "image/svg+xml", bytes: 1 }, preview: PHOTO.preview } as unknown as PlannedPhoto;
    for (const photo of [svg, sized(10 * MB + 1), sized(1, 3 * MB + 1), sized(0)])
      await expect(plan("ann", "open", photo)).rejects.toThrow();
    expect(await count("uploads")).toBe(0);
  });

  it("allows 40 photos a day, also when they are asked for at the same moment", async () => {
    await db.owner.query("INSERT INTO photo_days VALUES ('ann', (now() AT TIME ZONE 'UTC')::date, 37, 0)");
    const answers = await Promise.all(Array.from({ length: 6 }, () => plan("ann")));
    expect(answers.filter((answer) => answer && "uploadId" in answer)).toHaveLength(3);
    expect(answers.filter((answer) => answer && "refusal" in answer)).toEqual(
      Array(3).fill({ refusal: "photos-today" }),
    );
    // Others have their own, and tomorrow is another day.
    expect(await plan("ben")).toHaveProperty("uploadId");
    await db.owner.query("UPDATE photo_days SET day = day - 1");
    expect(await plan("ann")).toHaveProperty("uploadId");
  });

  it("allows 40 MB a day, and deleting gives nothing back", async () => {
    for (let i = 0; i < 3; i++) await checked("ann", "open", sized(10 * MB));
    await db.owner.query("DELETE FROM attachments");
    expect(await plan("ann", "open", sized(10 * MB, MB))).toEqual({ refusal: "photos-today" });
    expect(await plan("ann", "open", sized(9 * MB))).toHaveProperty("uploadId");
  });

  it("stops at 4 GB stored, counting what is on its way and what waits to be deleted", async () => {
    const fill = (bytes: number) =>
      db.owner.query("INSERT INTO storage_jobs (key, bytes) SELECT 'old', $1::int / 4 FROM generate_series(1, 4)", [
        bytes,
      ]);
    await fill(2_000_000_000);
    await fill(2_000_000_000 - 4 * 2000);
    // Each takes 2,000 until it is checked: both versions, in two places. Two people ask at a time.
    const answers = await Promise.all(["ann", "ben", "cat", "ann", "ben", "cat"].map((user) => plan(user)));
    expect(answers.filter((answer) => answer && "uploadId" in answer)).toHaveLength(4);
    expect(answers.filter((answer) => answer && "refusal" in answer)).toEqual(
      Array(2).fill({ refusal: "photos-full" }),
    );
  });

  it("counts the same bytes at every step until the files are gone", async () => {
    const id = await planned("ann");
    expect(await storedBytes()).toBe(2000);
    const held = await claimed("ann", id);
    expect(await storedBytes()).toBe(2000);
    await finish("ann", id, held);
    expect(await storedBytes()).toBe(2000);
    await db.owner.query("DELETE FROM attachments");
    expect(await storedBytes()).toBe(2000);
    await db.owner.query("UPDATE storage_jobs SET writable_until = NULL");
    const due = await nextStorageJobs(db.app, 100);
    await finishStorageJobs(
      db.app,
      due.map((job) => job.id),
      null,
    );
    expect(await storedBytes()).toBe(0);
  });
});

describe("checking an upload", () => {
  it("is for its uploader, while they can write there", async () => {
    const id = await planned("cat");
    expect([await claim("ann", id), await claim("cat", "no-such")]).toEqual([null, null]);
    expect((await db.raw.query("SELECT * FROM access.claim_upload($1)", [id])).rows).toEqual([]);
    await leave("cat");
    expect(await claim("cat", id)).toBeNull();
  });

  it("goes to one of two who ask at once, and to the next after two minutes, with other keys", async () => {
    const id = await planned("ann");
    const answers = await Promise.all([claim("ann", id), claim("ann", id)]);
    expect(answers).toContainEqual({ refusal: "being-checked" });
    const first = answers.find((answer) => answer && "full" in answer) as Claim;
    await db.owner.query("UPDATE uploads SET claimed_at = claimed_at - interval '3 minutes'");
    const second = await claimed("ann", id);
    expect(second.full.from).toBe(first.full.from);
    expect(second.full.to).not.toBe(first.full.to);
    // The first one's copies go, also if they are only made later.
    expect(await jobs()).toEqual(
      [first.full.to, first.preview.to].toSorted().map((key) => expect.objectContaining({ key, twice: true })),
    );
    // And it can't finish or end what the other one has now.
    expect(await finish("ann", id, first)).toEqual({ refusal: "being-checked" });
    await runAs(db.app, "ann", (tx) => giveUpUpload(tx, id, first, false));
    expect(await finish("ann", id, second)).toHaveProperty("photo.id", id);
  });

  it("gives the same photo when it is asked again", async () => {
    const id = await checked("ann");
    const photo = { id, type: "image/jpeg", width: 2048, height: 1365 };
    expect(await claim("ann", id)).toEqual({ photo });
    expect(await claim("ben", id)).toBeNull();
    await attach(id, "m_open");
    expect(await claim("ann", id)).toEqual({ photo });
    expect(await claim("ben", id)).toBeNull();
  });

  it("can be tried again after letting go, and is over after giving up", async () => {
    const id = await planned("ann");
    await runAs(db.app, "ben", async (tx) => giveUpUpload(tx, id, await claimed("ann", id), false));
    expect(await count("uploads")).toBe(1);
    await db.owner.query("UPDATE uploads SET claimed_at = NULL");
    const first = await claimed("ann", id);
    await runAs(db.app, "ann", (tx) => giveUpUpload(tx, id, first, true));
    const second = await claimed("ann", id);
    await runAs(db.app, "ann", (tx) => giveUpUpload(tx, id, second, false));
    expect(await claim("ann", id)).toBeNull();
    // Three attempts with two files each, and the two that were uploaded.
    expect(await jobs()).toHaveLength(8);
  });

  it("leaves nothing behind for someone who was removed meanwhile", async () => {
    const id = await planned("cat");
    const held = await claimed("cat", id);
    await leave("cat");
    expect(await finish("cat", id, held)).toBeNull();
    expect([await count("uploads"), await count("attachments")]).toEqual([0, 0]);
    expect((await jobs()).map(({ key }) => key)).toEqual(
      [held.full.from, held.full.to, held.preview.from, held.preview.to].toSorted(),
    );
  });

  it("either makes a photo or doesn't, when they are removed at the same moment", async () => {
    for (let round = 0; round < 10; round++) {
      await db.owner.query(
        "INSERT INTO conversation_members (conversation_id, profile_id) VALUES ('open', 'cat') ON CONFLICT DO NOTHING",
      );
      const id = await planned("cat");
      const held = await claimed("cat", id);
      const [answer] = await Promise.all([finish("cat", id, held), leave("cat")]);
      expect(await count("attachments")).toBe(answer ? 1 : 0);
      expect(await count("uploads")).toBe(0);
      await db.owner.query("DELETE FROM attachments");
    }
  });

  it("is over after five attempts, however often they fail", async () => {
    const id = await planned("ann");
    for (let attempt = 0; attempt < 5; attempt++) {
      const held = await claimed("ann", id);
      await runAs(db.app, "ann", (tx) => giveUpUpload(tx, id, held, true));
    }
    expect(await traffic()).toBe(5000);
    expect([await claim("ann", id), await claim("ann", id)]).toEqual([null, null]);
    expect(await traffic()).toBe(5000);
    expect(await count("uploads")).toBe(0);
    // Every copy that was ever started, and both uploaded files.
    expect(await jobs()).toHaveLength(12);
  });

  it("needs room for the copies of another attempt", async () => {
    const ids = [await planned("ann"), await planned("ben")];
    for (const [i, user] of ["ann", "ben"].entries()) {
      const held = await claimed(user, ids[i]!);
      await runAs(db.app, user, (tx) => giveUpUpload(tx, ids[i]!, held, true));
    }
    // 4,000 are taken by the two uploads, so there is room for one more pair of copies.
    await db.owner.query("INSERT INTO storage_jobs (key, bytes) SELECT 'old', 999998750 FROM generate_series(1, 4)");
    const before = [await storedBytes(), await traffic()];
    expect(before[0]).toBe(3_999_999_000);
    const answers = await Promise.all([claim("ann", ids[0]!), claim("ben", ids[1]!)]);
    expect(answers.filter((answer) => answer && "refusal" in answer)).toEqual([{ refusal: "photos-full" }]);
    expect(await storedBytes()).toBe(4_000_000_000);
    // The one that was refused kept its keys and cost nothing.
    expect(await traffic()).toBe(before[1]! + 1000);
    const claims = await db.owner.query("SELECT claims FROM uploads ORDER BY claims");
    expect(claims.rows).toEqual([{ claims: 1 }, { claims: 2 }]);
  });

  it("doesn't deadlock with others who upload, look at photos and leave", async () => {
    const id = await planned("ann");
    const shown = await sent("ben");
    await runAs(db.app, "ann", async (tx) => giveUpUpload(tx, id, await claimed("ann", id), true));
    for (let round = 0; round < 3; round++) {
      await db.owner.query(
        "INSERT INTO conversation_members (conversation_id, profile_id) VALUES ('open', 'cat') ON CONFLICT DO NOTHING",
      );
      await Promise.all([
        claim("ann", id),
        plan("ann"),
        plan("ben"),
        plan("cat"),
        files("ann", [shown]),
        files("ann", [shown]),
        files("cat", [shown]),
        leave("cat"),
      ]);
      await db.owner.query("UPDATE uploads SET claimed_at = NULL");
    }
  });

  it("is over an hour after it was asked for", async () => {
    const id = await planned("ann");
    await age("uploads", "61 minutes");
    expect(await claim("ann", id)).toBeNull();
  });
});

describe("seeing a photo", () => {
  const rows = (user: string) => runAs(db.app, user, (tx) => tx.select({ id: attachments.id }).from(attachments));

  it("is for its uploader until it is sent, and then for everyone in there", async () => {
    const id = await checked("ann", "secret");
    const seers = async () => {
      const seen = [];
      for (const user of ["ann", "ben", "cat", "dan"]) {
        const [listed, linked] = [await rows(user), await files(user, [id])];
        // The policy and the function have to agree.
        expect(linked, user).toHaveLength(listed.length);
        if (listed.length > 0) seen.push(user);
      }
      return seen;
    };
    expect(await seers()).toEqual(["ann"]);
    await attach(id, "m_secret");
    expect(await seers()).toEqual(["ann", "ben"]);
    await leave("ben", "secret");
    expect(await seers()).toEqual(["ann"]);
    // As if only the message had been blanked.
    await db.owner.query("UPDATE messages SET body = '', deleted_at = now() WHERE id = 'm_secret'");
    expect(await seers()).toEqual([]);
    expect((await db.raw.query("SELECT id FROM attachments")).rows).toEqual([]);
  });

  it("isn't for an uploader who left before sending it", async () => {
    const id = await checked("cat");
    await leave("cat");
    expect([await rows("cat"), await files("cat", [id])]).toEqual([[], []]);
  });

  it("leaves out hidden and missing ones alike", async () => {
    const [mine, hidden] = [await sent("ann"), await sent("ann", "secret")];
    expect(await files("cat", [hidden, mine, "no-such"], "full")).toEqual([
      { id: mine, key: expect.stringMatching(/^c\/open\//), type: "image/jpeg" },
    ]);
    expect(await files("cat", [mine])).toMatchObject([{ type: "image/webp" }]);
    expect(await files("cat", [])).toEqual([]);
  });

  it("answers for 50 at most", async () => {
    await db.owner.query(`
      INSERT INTO attachments (id, uploader_id, conversation_id, width, height, full_type, full_bytes, full_key,
          preview_type, preview_bytes, preview_key)
        SELECT 'p' || n, 'ann', 'open', 1, 1, 'image/jpeg', 1, 'f' || n, 'image/jpeg', 1, 'p' || n FROM generate_series(1, 60) n`);
    expect(
      await files(
        "ann",
        Array.from({ length: 60 }, (_, i) => `p${i + 1}`),
      ),
    ).toHaveLength(50);
  });

  it("makes a removal wait until the links are signed", async () => {
    const id = await sent("ann", "secret");
    const order: string[] = [];
    let leaving: Promise<unknown> | undefined;
    await runAs(db.app, "ben", async (tx) => {
      expect(await readPhotoFiles(tx, [id], "full")).toHaveLength(1);
      leaving = leave("ben", "secret").then(() => order.push("removed"));
      await expect
        .poll(async () => {
          const blocked =
            "SELECT FROM pg_stat_activity WHERE datname = current_database() AND cardinality(pg_blocking_pids(pid)) > 0";
          return (await db.owner.query(blocked)).rowCount;
        })
        .toBe(1);
      order.push("signed");
    });
    await leaving;
    expect(order).toEqual(["signed", "removed"]);
    expect(await files("ben", [id])).toEqual([]);
  });

  it("counts and returns what it saw, when the photo is deleted meanwhile", async () => {
    const id = await sent("ann");
    const before = await traffic();
    const holder = await db.owner.connect();
    try {
      // Holds up the last step, after the photo was found.
      await holder.query("BEGIN");
      await holder.query("SELECT FROM storage_traffic FOR UPDATE");
      const asked = files("cat", [id]);
      await expect
        .poll(async () => {
          const blocked =
            "SELECT FROM pg_stat_activity WHERE datname = current_database() AND cardinality(pg_blocking_pids(pid)) > 0";
          return (await db.owner.query(blocked)).rowCount;
        })
        .toBe(1);
      await db.owner.query("DELETE FROM attachments");
      await holder.query("COMMIT");
      expect(await asked).toEqual([{ id, key: expect.stringMatching(/^c\/open\//), type: "image/webp" }]);
    } finally {
      holder.release();
    }
    expect(await traffic()).toBe(before + 100);
    expect(await files("cat", [id])).toEqual([]);
  });

  it("keeps the keys, and the other tables, from the app", async () => {
    await sent("ann");
    for (const query of [
      "SELECT full_key FROM attachments",
      "SELECT preview_key FROM attachments",
      "UPDATE attachments SET message_id = 'm_open'",
      "DELETE FROM attachments",
      ...[uploads, storageJobs, photoDays, storageTraffic].map((_, i) => {
        const name = ["uploads", "storage_jobs", "photo_days", "storage_traffic"][i];
        return `SELECT * FROM ${name}`;
      }),
      "SELECT access.stored_bytes()",
      "SELECT access.take_traffic(1)",
    ])
      await expect(
        runAs(db.app, "ann", (tx) => tx.execute(query)),
        query,
      ).rejects.toThrow();
  });
});

describe("a person's traffic of the day", () => {
  const LIMIT = 200 * MB;
  const used = async (user: string) =>
    (await db.owner.query("SELECT traffic FROM photo_days WHERE profile_id = $1", [user])).rows[0]?.traffic;

  it("stops at 200 MB, for links and checks alike, and only for them", async () => {
    const id = await sent("ann");
    const waiting = await planned("cat");
    await files("cat", [id]);
    expect([await used("ann"), await used("cat")]).toEqual([1000, 100]);

    await db.owner.query("UPDATE photo_days SET traffic = $1 WHERE profile_id = 'cat'", [LIMIT - 250]);
    const before = await traffic();
    const answers = await Promise.all([1, 2, 3, 4].map(() => files("cat", [id])));
    expect(answers.filter((answer) => "refusal" in answer)).toEqual(Array(2).fill({ refusal: "photos-seen-today" }));
    expect(await claim("cat", waiting)).toEqual({ refusal: "photos-seen-today" });
    expect(await plan("cat")).toEqual({ refusal: "photos-seen-today" });
    // What was refused doesn't use up anything of the month.
    expect(await traffic()).toBe(before + 200);
    expect(await files("ben", [id])).toHaveLength(1);
    // Nor does it say that a hidden photo exists.
    expect(await files("cat", [await sent("ann", "secret")])).toEqual([]);

    await db.owner.query("UPDATE photo_days SET day = day - 1");
    expect(await files("cat", [id])).toHaveLength(1);
  });

  it("refuses more than that at once, also as the first thing of the day", async () => {
    await db.owner.query(`
      INSERT INTO attachments (id, uploader_id, conversation_id, width, height, full_type, full_bytes, full_key,
          preview_type, preview_bytes, preview_key)
        SELECT 'p' || n, 'ann', 'open', 1, 1, 'image/gif', 10485760, 'f' || n, 'image/jpeg', 1, 'p' || n
        FROM generate_series(1, 21) n`);
    const ids = Array.from({ length: 21 }, (_, i) => `p${i + 1}`);
    expect(await files("ann", ids, "full")).toEqual({ refusal: "photos-seen-today" });
    expect(await files("ann", ids.slice(1), "full")).toHaveLength(20);
  });

  it("isn't used up while everyone's photos are paused", async () => {
    const id = await sent("ann");
    await files("cat", [id]);
    await db.owner.query("UPDATE storage_traffic SET bytes = 3000000000");
    expect(await files("cat", [id])).toEqual({ refusal: "photos-paused" });
    expect(await used("cat")).toBe(100);
  });
});

describe("the month's traffic", () => {
  it("counts what is signed and what we read ourselves, and stops at 3 GB", async () => {
    const id = await sent("ann");
    // Read once to check it.
    expect(await traffic()).toBe(1000);
    await files("cat", [id, "no-such"]);
    await files("cat", [id], "full");
    // Nothing is counted for someone who gets nothing.
    await files("dan", [id], "full");
    expect(await traffic()).toBe(2000);

    const waiting = await planned("ann");
    await db.owner.query("UPDATE storage_traffic SET bytes = 3000000000 - 250");
    const answers = await Promise.all([1, 2, 3, 4].map(() => files("cat", [id])));
    expect(answers.filter((answer) => "refusal" in answer)).toEqual(Array(2).fill({ refusal: "photos-paused" }));
    expect(await plan("ann")).toEqual({ refusal: "photos-paused" });
    expect(await claim("ann", waiting)).toEqual({ refusal: "photos-paused" });
    // Which nobody hears about a photo they can't see.
    expect(await files("dan", [id])).toEqual([]);

    await db.owner.query("UPDATE storage_traffic SET month = month - interval '1 month'");
    expect(await files("cat", [id])).toHaveLength(1);
  });
});

describe("deleting", () => {
  it.each([
    ["the message", () => runAs(db.app, "ann", (tx) => deleteMessage(tx, "m_open"))],
    ["the channel", () => runAs(db.app, "ann", (tx) => deleteChannel(tx, "open"))],
    ["the club", () => runAs(db.app, "ann", (tx) => deleteClub(tx, "run"))],
  ])("%s queues its photos in the same transaction", async (_name, remove) => {
    const id = await sent("ann");
    await sent("ann", "open", 1);
    await db.owner.query("TRUNCATE storage_jobs");
    const [file] = (await files("ann", [id])) as { key: string }[];
    await remove();
    expect(await count("attachments")).toBe(0);
    const waiting = await jobs();
    expect(waiting).toHaveLength(4);
    expect(waiting).toContainEqual({ key: file!.key, bytes: 100, twice: false });
  });

  it("keeps the files when the deletion fails", async () => {
    await sent("ann");
    await db.owner.query("TRUNCATE storage_jobs");
    await expect(
      runAs(db.app, "ann", async (tx) => {
        await deleteMessage(tx, "m_open");
        throw new Error("no");
      }),
    ).rejects.toThrow("no");
    expect([await count("attachments"), await count("storage_jobs")]).toEqual([1, 0]);
  });

  it("queues an upload that was on its way, and unsent photos", async () => {
    await planned("ann");
    await checked("ann");
    await db.owner.query("TRUNCATE storage_jobs");
    await runAs(db.app, "ann", (tx) => deleteChannel(tx, "open"));
    expect((await jobs()).map(({ twice }) => twice).toSorted()).toEqual([false, false, true, true]);
  });

  it("can't put a photo into a message of another channel", async () => {
    const id = await checked("ann");
    await expect(attach(id, "m_secret")).rejects.toThrow("message_in_same_conversation");
  });
});

describe("the sweep", () => {
  it("ends uploads after an hour and unsent photos after a day", async () => {
    await planned("ann");
    const unsent = await checked("ann");
    const kept = await sent("ann");
    await sweepPhotos(db.app);
    expect([await count("uploads"), await count("attachments")]).toEqual([1, 2]);

    await age("uploads", "61 minutes");
    await age("attachments", "61 minutes");
    await sweepPhotos(db.app);
    expect([await count("uploads"), await count("attachments")]).toEqual([0, 2]);

    await age("attachments", "24 hours");
    await sweepPhotos(db.app);
    const { rows } = await db.owner.query("SELECT id FROM attachments");
    expect(rows).toEqual([{ id: kept }]);
    expect(rows).not.toContainEqual({ id: unsent });
  });

  it("leaves alone what is being checked or sent right now", async () => {
    const id = await planned("ann");
    await claimed("ann", id);
    await age("uploads", "61 minutes");
    const unsent = await checked("ann");
    await age("attachments", "25 hours");
    const sender = await db.owner.connect();
    try {
      await sender.query("BEGIN");
      await sender.query("UPDATE attachments SET message_id = 'm_open', position = 0 WHERE id = $1", [unsent]);
      await sweepPhotos(db.app);
      await sender.query("COMMIT");
    } finally {
      sender.release();
    }
    await sweepPhotos(db.app);
    expect([await count("uploads"), await count("attachments")]).toEqual([1, 1]);
  });
});

describe("sending with photos", () => {
  type Sent = { channel?: string; body?: string; clientMsgId?: string; parentId?: string };
  const send = (user: string, photos: ChosenPhoto[], { channel = "open", body = "", ...rest }: Sent = {}) =>
    runAs(db.app, user, (tx) =>
      sendMessage(tx, { conversationId: channel, clientMsgId: newClientId(), body, photos, ...rest }),
    );
  const edit = (user: string, id: string, body: string) => runAs(db.app, user, (tx) => editMessage(tx, id, body));

  it("keeps their order and descriptions, with or without text", async () => {
    const [first, second] = [await checked("ann"), await checked("ann")];
    const row = await send("ann", [{ id: second, description: "The bridge" }, { id: first }]);
    const size = { type: "image/jpeg", width: 2048, height: 1365 };
    const photos = [
      { id: second, ...size, description: "The bridge" },
      { id: first, ...size },
    ];
    expect(row).toMatchObject({ body: "", photos });
    const page = await runAs(db.app, "cat", (tx) => readPage(tx, "open", null), SNAPSHOT);
    expect(page.rows.at(-1)).toMatchObject({ id: row.id, photos });
    expect(await files("cat", [first, second])).toHaveLength(2);

    const answer = await send("ann", [{ id: await checked("ann") }], { body: "and this", parentId: row.id });
    const thread = await runAs(db.app, "cat", (tx) => readThread(tx, "open", row.id), SNAPSHOT);
    expect(thread.parent.photos).toEqual(photos);
    expect(thread.replies).toEqual([expect.objectContaining({ id: answer.id, photos: [expect.anything()] })]);
    // A stub has nothing of the thread's, and a message without photos doesn't mention any.
    const { rows } = await runAs(db.app, "cat", (tx) => readPage(tx, "open", null), SNAPSHOT);
    expect(rows.at(-1)).not.toHaveProperty("photos");
    expect(rows.at(0)).not.toHaveProperty("photos");
    const at = { around: row.id };
    const window = await runAs(db.app, "cat", (tx) => readWindow(tx, "open", null, at), SNAPSHOT);
    expect(window.rows.find(({ id }) => id === row.id)?.photos).toEqual(photos);
  });

  it("takes only the sender's own, from there and not used yet, and stores nothing otherwise", async () => {
    const mine = await checked("ann");
    const before = await count("messages");
    const refused = async (photos: ChosenPhoto[], extra?: Sent) =>
      expect(send("ann", photos, { body: "look", ...extra })).rejects.toThrow(NotAMember);
    await refused([{ id: mine }, { id: await checked("ben") }]);
    await refused([{ id: mine }], { channel: "secret" });
    await refused([{ id: mine }, { id: mine }]);
    await refused([{ id: mine }, { id: "no-such" }]);
    await refused([{ id: mine }, { id: await planned("ann") }]);
    expect(await count("messages")).toBe(before);
    await send("ann", [{ id: mine }]);
    await refused([{ id: mine }]);
  });

  it("finds an earlier attempt first, and two at once store one message", async () => {
    const photos = [{ id: await checked("ann") }];
    const clientMsgId = newClientId();
    const sent = await Promise.all([1, 2, 3].map(() => send("ann", photos, { clientMsgId })));
    expect(new Set(sent.map(({ id }) => id)).size).toBe(1);
    expect(sent.every((row) => row.photos?.length === 1)).toBe(true);
    // Under another key, the photo is taken.
    const both = [{ id: await checked("ann") }];
    const answers = await Promise.allSettled([send("ann", both), send("ann", both)]);
    expect(answers.map(({ status }) => status).toSorted()).toEqual(["fulfilled", "rejected"]);
  });

  it("doesn't send what the clean-up has taken, nor clean up what was sent", async () => {
    const id = await checked("ann");
    await age("attachments", "2 days");
    const sweeper = await db.owner.connect();
    await sweeper.query("BEGIN");
    await sweeper.query("SELECT access.sweep_photos()");
    const sending = expect(send("ann", [{ id }])).rejects.toThrow(NotAMember);
    await sweeper.query("COMMIT");
    sweeper.release();
    await sending;

    const kept = await checked("ann");
    await age("attachments", "2 days");
    await send("ann", [{ id: kept }]);
    await sweepPhotos(db.app);
    expect(await files("ann", [kept])).toHaveLength(1);
  });

  it("needs text or a photo in every function that writes a message", async () => {
    await expect(send("ann", [])).rejects.toThrow(RangeError);
    const raw = (call: string) => runAs(db.app, "ann", (tx) => tx.execute(sql.raw(`SELECT * FROM access.${call}`)));
    for (const call of [
      "send_with_photos('open', uuidv7(), '', NULL, '{}', '{}')",
      "send_with_photos('open', uuidv7(), '', NULL, NULL, '{}')",
      "send_with_photos('open', uuidv7(), 'hello', NULL, NULL, NULL)",
      "send_message('open', uuidv7(), '', NULL)",
      "send_message('open', uuidv7(), '')",
      "edit_message('m_open', '')",
    ])
      await expect(raw(call), call).rejects.toMatchObject({ cause: { code: "23514" } });
    // What the previous version of the site calls.
    expect(await raw("send_message('open', uuidv7(), 'hello', NULL)")).toMatchObject({ rowCount: 1 });

    const row = await send("ann", [{ id: await checked("ann") }], { body: "look" });
    expect(await edit("ann", row.id, " ")).toMatchObject({ body: "", edited: true, photos: row.photos });
    await expect(edit("ben", row.id, "")).rejects.toThrow(NotAMember);
    const plain = await send("ann", [], { body: "look" });
    await expect(edit("ann", plain.id, "")).rejects.toThrow(RangeError);
  });

  it("loses the photos with the message", async () => {
    const id = await checked("ann");
    const row = await send("ann", [{ id }], { body: "look" });
    const deleted = await runAs(db.app, "ann", (tx) => deleteMessage(tx, row.id));
    expect(deleted).toMatchObject({ deleted: true });
    expect(deleted).not.toHaveProperty("photos");
    expect(await files("ann", [id])).toEqual([]);
    expect(await jobs()).not.toEqual([]);
  });
});
