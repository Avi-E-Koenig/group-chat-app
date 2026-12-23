import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { removeFromChannel } from "../db/channels.ts";
import type { Tx } from "../db/client.ts";
import { deleteMessage } from "../db/messages.ts";
import { planUpload, readPhotoFiles } from "../db/photos.ts";
import { createTestDb, seedTestClubs, type TestDb } from "../db/testing.ts";
import { runAs } from "../db/with-user.ts";
import { app1, exif, gif, GPS, jpeg, png } from "../domain/image-testing.ts";
import type { ImageType } from "../domain/image-type.ts";
import { confirmUpload } from "./confirm.ts";
import { runDeletions } from "./outbox.ts";
import { createTestStorage, put, type TestStorage } from "./testing.ts";

let db: TestDb;
let storage: TestStorage;
beforeAll(async () => {
  [db, storage] = await Promise.all([createTestDb(), createTestStorage()]);
});
beforeEach(async () => {
  await storage.empty();
  await db.owner.query("TRUNCATE profiles, clubs, realtime_jobs, storage_jobs, storage_traffic CASCADE");
  await seedTestClubs(db.owner);
});
afterAll(async () => {
  await Promise.all([db.drop(), storage.drop()]);
});

const as =
  (user: string) =>
  <T>(work: (tx: Tx) => Promise<T>) =>
    runAs(db.app, user, work);

const FULL = jpeg(2048, 1365);
const PREVIEW = jpeg(800, 533);
type Sent = { file: Uint8Array; type?: ImageType };

/** Asks for a place for both files and has it signed, without uploading. */
async function plan(user: string, full: Sent = { file: FULL }, preview: Sent = { file: PREVIEW }) {
  const files = {
    full: { type: full.type ?? "image/jpeg", bytes: full.file.length },
    preview: { type: preview.type ?? "image/jpeg", bytes: preview.file.length },
  };
  const planned = await as(user)((tx) => planUpload(tx, "open", files));
  if (!planned || "refusal" in planned) throw new Error("Not planned");
  const { uploadId, incoming } = planned;
  const urls = {
    full: await storage.signPut(incoming.full, files.full),
    preview: await storage.signPut(incoming.preview, files.preview),
  };
  const upload = async () => {
    expect(await put(urls.full, full.file, files.full.type)).toBe(200);
    expect(await put(urls.preview, preview.file, files.preview.type)).toBe(200);
  };
  return { uploadId, urls, upload };
}
const confirm = (user: string, id: string, using: Parameters<typeof confirmUpload>[1] = storage) =>
  confirmUpload(as(user), using, id);
async function stored(user: string, id: string): Promise<Uint8Array> {
  const [file] = (await as(user)((tx) => readPhotoFiles(tx, [id], "full"))) as { key: string; type: ImageType }[];
  return new Uint8Array(await (await fetch(await storage.signGet(file!.key, file!.type))).arrayBuffer());
}
const clean = () => runDeletions(db.app, storage.remove);
/** As if the time for a late write had passed. */
const wait = () =>
  db.owner.query("UPDATE storage_jobs SET due_at = now() - interval '1 second', writable_until = NULL");

it("turns an upload into a photo and clears away what was uploaded", async () => {
  const { uploadId, upload } = await plan("ann");
  await upload();
  expect(await confirm("ann", uploadId)).toEqual({
    photo: { id: uploadId, type: "image/jpeg", width: 2048, height: 1365 },
  });
  expect(await stored("ann", uploadId)).toEqual(FULL);
  await clean();
  expect((await storage.keys()).map((key) => key.split("/").slice(0, 2).join("/"))).toEqual(["c/open", "c/open"]);
});

it("keeps a GIF moving, next to a still preview", async () => {
  const { uploadId, upload } = await plan("ann", { file: gif(3000, 100), type: "image/gif" }, { file: PREVIEW });
  await upload();
  expect(await confirm("ann", uploadId)).toMatchObject({ photo: { type: "image/gif", width: 3000 } });
});

describe("a file that is uploaded again with the same link", () => {
  // As long as the real one, so the signature allows it.
  const evil = jpeg(2048, 1365);
  evil[evil.length - 3] = 57;
  const html = new TextEncoder().encode("<script>alert(1)</script>".padEnd(FULL.length));

  it("before the check is checked like the first", async () => {
    const { uploadId, urls, upload } = await plan("ann");
    await upload();
    expect(await put(urls.full, html, "image/jpeg")).toBe(200);
    expect(await confirm("ann", uploadId)).toEqual({ refusal: "not-a-photo" });
  });

  it("between the copy and the check doesn't reach the photo", async () => {
    const { uploadId, urls, upload } = await plan("ann");
    await upload();
    const read: TestStorage["read"] = async (key, bytes) => {
      expect(await put(urls.full, html, "image/jpeg")).toBe(200);
      return storage.read(key, bytes);
    };
    expect(await confirm("ann", uploadId, { ...storage, read })).toHaveProperty("photo");
    expect(await stored("ann", uploadId)).toEqual(FULL);
  });

  it("after the check doesn't reach the photo either, and is deleted in the end", async () => {
    const { uploadId, urls, upload } = await plan("ann");
    await upload();
    await confirm("ann", uploadId);
    await clean();
    expect(await put(urls.full, evil, "image/jpeg")).toBe(200);
    expect(await confirm("ann", uploadId)).toHaveProperty("photo");
    expect(await stored("ann", uploadId)).toEqual(FULL);
    expect((await storage.keys()).filter((key) => key.startsWith("incoming/"))).toHaveLength(1);
    // Not yet, because the link could still be used.
    expect(await clean()).toEqual({ done: 0, failed: 0 });
    await wait();
    await clean();
    expect((await storage.keys()).filter((key) => key.startsWith("incoming/"))).toEqual([]);
  });

  it("can't slip in through an earlier attempt that finishes late", async () => {
    const { uploadId, urls, upload } = await plan("ann");
    await upload();
    let copyNow = () => {};
    const slow = new Promise<void>((resolve) => (copyNow = resolve));
    const copy = vi.fn<TestStorage["copy"]>(async (from, to) => {
      await slow;
      return storage.copy(from, to);
    });
    const first = confirm("ann", uploadId, { ...storage, copy });
    await expect.poll(() => copy.mock.calls.length).toBe(2);
    await db.owner.query("UPDATE uploads SET claimed_at = claimed_at - interval '3 minutes'");
    expect(await confirm("ann", uploadId)).toHaveProperty("photo");
    expect(await put(urls.full, evil, "image/jpeg")).toBe(200);
    copyNow();
    expect(await first).toBeNull();
    expect(await stored("ann", uploadId)).toEqual(FULL);
    await wait();
    await clean();
    expect(await storage.keys()).toHaveLength(2);
  });
});

it.each<[string, Sent, Sent]>([
  ["HTML named as a JPEG", { file: new TextEncoder().encode("<!doctype html><p>hello</p>") }, { file: PREVIEW }],
  ["a PNG named as a JPEG", { file: png(100, 100) }, { file: PREVIEW }],
  ["a picture that is too large", { file: jpeg(2049, 100) }, { file: PREVIEW }],
  ["a preview that is too large", { file: FULL }, { file: jpeg(801, 100) }],
  ["a preview that isn't a picture", { file: FULL }, { file: new Uint8Array(50) }],
  ["a photo that says where it was taken", { file: jpeg(9, 9, app1("Exif\0\0", exif(GPS))) }, { file: PREVIEW }],
  ["a preview that says it", { file: FULL }, { file: jpeg(9, 9, app1("Exif\0\0", exif(GPS))) }],
])("refuses %s, and keeps nothing of it", async (_name, full, preview) => {
  const { uploadId, upload } = await plan("ann", full, preview);
  await upload();
  expect(await confirm("ann", uploadId)).toEqual({ refusal: "not-a-photo" });
  expect(await confirm("ann", uploadId)).toBeNull();
  await clean();
  expect(await storage.keys()).toEqual([]);
});

it("waits for a file that hasn't arrived, and works once it has", async () => {
  const { uploadId, urls, upload } = await plan("ann");
  expect(await confirm("ann", uploadId)).toEqual({ refusal: "not-uploaded" });
  await put(urls.full, FULL, "image/jpeg");
  expect(await confirm("ann", uploadId)).toEqual({ refusal: "not-uploaded" });
  await upload();
  expect(await confirm("ann", uploadId)).toHaveProperty("photo");
  await wait();
  await clean();
  expect(await storage.keys()).toHaveLength(2);
});

it("can be tried again at once after the storage failed", async () => {
  const { uploadId, upload } = await plan("ann");
  await upload();
  const read = () => Promise.reject(new Error("The storage is down"));
  await expect(confirm("ann", uploadId, { ...storage, read })).rejects.toThrow("down");
  expect(await confirm("ann", uploadId)).toHaveProperty("photo");
});

it("makes one photo of an upload that is confirmed twice at once", async () => {
  const { uploadId, upload } = await plan("ann");
  await upload();
  const answers = await Promise.all([confirm("ann", uploadId), confirm("ann", uploadId)]);
  expect(answers).toContainEqual(expect.objectContaining({ photo: expect.anything() }));
  expect(await confirm("ann", uploadId)).toHaveProperty("photo.id", uploadId);
  expect((await db.owner.query("SELECT FROM attachments")).rowCount).toBe(1);
});

it("keeps no copy for someone who is removed while it is checked", async () => {
  const { uploadId, upload } = await plan("cat");
  await upload();
  const read: TestStorage["read"] = async (key, bytes) => {
    const file = await storage.read(key, bytes);
    await as("cat")((tx) => removeFromChannel(tx, "open", "cat"));
    return file;
  };
  expect(await confirm("cat", uploadId, { ...storage, read })).toBeNull();
  await clean();
  expect(await storage.keys()).toEqual([]);
});

describe("runDeletions", () => {
  async function photoInMessage() {
    const { uploadId, upload } = await plan("ann");
    await upload();
    await confirm("ann", uploadId);
    await wait();
    await clean();
    await db.owner.query("UPDATE attachments SET message_id = 'm_open', position = 0");
  }
  const waiting = async () =>
    (await db.owner.query("SELECT attempts, last_error, due_at > now() AS later FROM storage_jobs")).rows;

  it("erases a deleted message's photo", async () => {
    await photoInMessage();
    expect(await storage.keys()).toHaveLength(2);
    await as("ann")((tx) => deleteMessage(tx, "m_open"));
    expect(await clean()).toEqual({ done: 2, failed: 0 });
    expect([await storage.keys(), await waiting()]).toEqual([[], []]);
  });

  it("keeps what failed for a later run, says why, and doesn't hold up the rest", async () => {
    await photoInMessage();
    await as("ann")((tx) => deleteMessage(tx, "m_open"));
    let calls = 0;
    const remove = (key: string) => (calls++ === 0 ? Promise.reject(new Error("no")) : storage.remove(key));
    expect(await runDeletions(db.app, remove)).toEqual({ done: 1, failed: 1 });
    expect(await waiting()).toEqual([{ attempts: 1, last_error: "Error: no", later: true }]);
    expect(await clean()).toEqual({ done: 0, failed: 0 });
    await db.owner.query("UPDATE storage_jobs SET due_at = now() - interval '1 second'");
    expect(await clean()).toEqual({ done: 1, failed: 0 });
    expect(await storage.keys()).toEqual([]);
  });

  it("gives each file to one worker, and holds no lock while the storage works", async () => {
    await db.owner.query("INSERT INTO storage_jobs (key, bytes) SELECT 'k' || n, 1 FROM generate_series(1, 120) n");
    const removed: string[] = [];
    const remove = async (key: string) => {
      removed.push(key);
      const locks = "SELECT FROM storage_jobs WHERE key = $1 FOR UPDATE NOWAIT";
      await db.owner.query(locks, [key]);
    };
    await Promise.all([1, 2, 3].map(() => runDeletions(db.app, remove)));
    expect(removed).toHaveLength(120);
    expect(new Set(removed).size).toBe(120);
    expect(await waiting()).toEqual([]);
  });

  it("stops when nothing works", async () => {
    await db.owner.query("INSERT INTO storage_jobs (key, bytes) SELECT 'k' || n, 1 FROM generate_series(1, 120) n");
    const remove = vi.fn(() => Promise.reject(new Error("down")));
    expect(await runDeletions(db.app, remove)).toEqual({ done: 0, failed: 50 });
  });
});
