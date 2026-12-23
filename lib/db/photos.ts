import { eq, sql } from "drizzle-orm";
import type { ImageType } from "../domain/image-type.ts";
import type { Photo, PhotoRefusal, PlannedFile, PlannedPhoto, Version } from "../domain/photo.ts";
import type { Database, Tx } from "./client.ts";
import { attachments } from "./schema.ts";

type Refused = { refusal: PhotoRefusal };
export type Keys = Record<Version, string>;

/** Makes room for a photo and says where its two files may go. Null when they can't write in that conversation. */
export async function planUpload(
  tx: Tx,
  channelId: string,
  { full, preview }: PlannedPhoto,
): Promise<{ uploadId: string; incoming: Keys } | Refused | null> {
  const [row] = await call<{ upload: string; full_key: string; preview_key: string; refusal: PhotoRefusal | null }>(
    tx,
    sql`access.plan_upload(${channelId}, ${full.type}, ${full.bytes}, ${preview.type}, ${preview.bytes})`,
  );
  if (!row) return null;
  if (row.refusal) return { refusal: row.refusal };
  return { uploadId: row.upload, incoming: { full: row.full_key, preview: row.preview_key } };
}

/** Where to copy the files from and to. Whoever has a claim is the only one to check the upload for two minutes. */
export type Claim = Record<Version, PlannedFile & { from: string; to: string }>;

/** Null when there is no such upload of theirs, or they can't write there any more. */
export async function claimUpload(tx: Tx, uploadId: string): Promise<Claim | { photo: Photo } | Refused | null> {
  const [row] = await call<{
    photo: string | null;
    refusal: PhotoRefusal | null;
    incoming_full_key: string;
    incoming_preview_key: string;
    full_key: string;
    preview_key: string;
    full_type: ImageType;
    preview_type: ImageType;
    full_bytes: number;
    preview_bytes: number;
  }>(tx, sql`access.claim_upload(${uploadId})`);
  if (!row) return null;
  if (row.refusal) return { refusal: row.refusal };
  if (row.photo) return found(await readPhoto(tx, row.photo));
  return {
    full: { type: row.full_type, bytes: row.full_bytes, from: row.incoming_full_key, to: row.full_key },
    preview: { type: row.preview_type, bytes: row.preview_bytes, from: row.incoming_preview_key, to: row.preview_key },
  };
}

/** Lets go of a claim. With `mayRetry: false` the upload is over, and its files go. */
export async function giveUpUpload(tx: Tx, uploadId: string, claim: Claim, mayRetry: boolean): Promise<void> {
  await tx.execute(sql`select access.give_up_upload(${uploadId}, ${claim.full.to}, ${mayRetry})`);
}

/** Null, and the copies go, when they can't write there any more. */
export async function finishUpload(
  tx: Tx,
  uploadId: string,
  claim: Claim,
  { width, height }: { width: number; height: number },
): Promise<{ photo: Photo } | Refused | null> {
  const [row] = await call<{ photo: string; refusal: PhotoRefusal | null }>(
    tx,
    sql`access.finish_upload(${uploadId}, ${claim.full.to}, ${width}, ${height})`,
  );
  if (!row) return null;
  return row.refusal ? { refusal: row.refusal } : found(await readPhoto(tx, row.photo));
}

const found = (photo: Photo | null) => photo && { photo };

/** RLS decides whether they may see it. */
async function readPhoto(tx: Tx, id: string): Promise<Photo | null> {
  const { width, height, fullType } = attachments;
  const [photo] = await tx
    .select({ id: attachments.id, type: sql<ImageType>`${fullType}`, width, height })
    .from(attachments)
    .where(eq(attachments.id, id));
  return photo ?? null;
}

/**
 * The files behind the photos they may see, which counts as traffic. The others are left out. Until the transaction ends,
 * nobody can take them out of those conversations, so sign the links before that.
 */
export async function readPhotoFiles(
  tx: Tx,
  ids: string[],
  version: Version,
): Promise<{ id: string; key: string; type: ImageType }[] | Refused> {
  const rows = await call<{ photo: string; key: string; type: ImageType; refusal: PhotoRefusal | null }>(
    tx,
    sql`access.photo_links(${sql.param(ids)}::text[], ${version === "full"})`,
  );
  if (rows[0]?.refusal) return { refusal: rows[0].refusal };
  return rows.map(({ photo, key, type }) => ({ id: photo, key, type }));
}

/** Ends what was never finished or sent. Acts for nobody. */
export async function sweepPhotos(db: Database): Promise<void> {
  await db.execute(sql`select access.sweep_photos()`);
}

/** Files to delete. After two minutes without an answer they are given out again. */
export const nextStorageJobs = (db: Database, most: number) =>
  call<{ id: string; key: string }>(db, sql`access.next_storage_jobs(${most})`);

export async function finishStorageJobs(db: Database, ids: string[], error: string | null): Promise<void> {
  await db.execute(sql`select access.finish_storage_jobs(${sql.param(ids)}::text[], ${error})`);
}

async function call<Row>(db: Database | Tx, name: ReturnType<typeof sql>): Promise<Row[]> {
  return ((await db.execute(sql`select * from ${name}`)) as unknown as { rows: Row[] }).rows;
}
