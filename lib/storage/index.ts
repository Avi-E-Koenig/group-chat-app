import "server-only";
import { dbWithoutUser, withUser } from "@/lib/db";
import { planUpload, readPhotoFiles, sweepPhotos } from "@/lib/db/photos";
import { sweepPreviews } from "@/lib/db/previews";
import type { PlannedPhoto, Version } from "@/lib/domain/photo";
import { confirmUpload } from "./confirm.ts";
import { runDeletions } from "./outbox.ts";
import { createStorage, type PhotoStorage } from "./s3.ts";
import { readStorageSettings } from "./settings.ts";

let ready: { photosOn: boolean; storage: PhotoStorage | null } | undefined;

function getReady() {
  if (!ready) {
    const { photosOn, storage } = readStorageSettings(process.env);
    ready = { photosOn, storage: storage && createStorage(storage) };
  }
  return ready;
}

/** For the page, which has to work also when the storage isn't set up. */
export function arePhotosOn(): boolean {
  try {
    const { photosOn, storage } = getReady();
    return photosOn && storage !== null;
  } catch (error) {
    console.error("Photos are off", error);
    return false;
  }
}

/** Null while photos are switched off. */
export function photosOf(userId: string) {
  const { photosOn, storage } = getReady();
  if (!photosOn || !storage) return null;
  return {
    /** Where to PUT both files, with the type as `content-type`, within five minutes. */
    async plan(channelId: string, photo: PlannedPhoto) {
      const planned = await withUser(userId, (tx) => planUpload(tx, channelId, photo));
      if (!planned || "refusal" in planned) return planned;
      const { uploadId, incoming } = planned;
      const [full, preview] = await Promise.all([
        storage.signPut(incoming.full, photo.full),
        storage.signPut(incoming.preview, photo.preview),
      ]);
      return { uploadId, full, preview };
    },

    confirm: (uploadId: string) => confirmUpload((work) => withUser(userId, work), storage, uploadId),

    /** Links that work for a minute. Photos they can't see are left out. */
    links: (ids: string[], version: Version) =>
      withUser(userId, async (tx) => {
        const files = await readPhotoFiles(tx, ids, version);
        if ("refusal" in files) return files;
        // Before the transaction ends, because a removal waits for it.
        const links = files.map(async ({ id, key, type }) => ({ id, url: await storage.signGet(key, type) }));
        return { links: await Promise.all(links) };
      }),
  };
}

/** For the images of link previews, which don't depend on photos being on. Null where there is no storage. */
export const cardStorage = (): PhotoStorage | null => getReady().storage;

/** Never throws: the files stay in the outbox, and the next run tries again. */
export async function deleteWaitingFiles(): Promise<{ done: number; failed: number }> {
  try {
    const { storage } = getReady();
    // Also with photos switched off: what someone deletes has to go.
    return storage ? await runDeletions(dbWithoutUser(), storage.remove) : { done: 0, failed: 0 };
  } catch (error) {
    console.error("Files not deleted", error);
    return { done: 0, failed: 1 };
  }
}

/** Ends what was never finished or sent and what is too old, and deletes everything that waits. */
export async function sweepStorage(): Promise<{ done: number; failed: number }> {
  try {
    // Also without a storage, because previews can do without one.
    await sweepPreviews(dbWithoutUser());
    if (getReady().storage) await sweepPhotos(dbWithoutUser());
  } catch (error) {
    console.error("Photos and previews not swept", error);
    return { done: 0, failed: 1 };
  }
  return deleteWaitingFiles();
}
