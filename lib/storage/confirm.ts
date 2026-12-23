import type { Tx } from "../db/client.ts";
import { type Claim, claimUpload, finishUpload, giveUpUpload } from "../db/photos.ts";
import { type ImageFile, readImageFile } from "../domain/image-file.ts";
import { isAsPlanned, type Photo, type PhotoRefusal, type Version } from "../domain/photo.ts";
import type { PhotoStorage } from "./s3.ts";

/** One transaction as the uploader. */
export type AsUser = <T>(work: (tx: Tx) => Promise<T>) => Promise<T>;

/**
 * Turns an upload into a photo. It copies first and checks the copies, because the browser can still write to where it
 * uploaded (ADR 0009). No transaction is open while the storage works. Asking again is safe, and gives the same photo.
 */
export async function confirmUpload(
  asUser: AsUser,
  storage: Pick<PhotoStorage, "copy" | "read">,
  uploadId: string,
): Promise<{ photo: Photo } | { refusal: PhotoRefusal } | null> {
  const claim = await asUser((tx) => claimUpload(tx, uploadId));
  if (!claim || !("full" in claim)) return claim;
  const giveUp = (mayRetry: boolean) => asUser((tx) => giveUpUpload(tx, uploadId, claim, mayRetry));

  let full: ImageFile | null;
  try {
    const { full: big, preview: small } = claim;
    const copied = await Promise.all([storage.copy(big.from, big.to), storage.copy(small.from, small.to)]);
    if (copied.includes(false)) {
      await giveUp(true);
      return { refusal: "not-uploaded" };
    }
    const [file, preview] = await Promise.all([check(storage, claim, "full"), check(storage, claim, "preview")]);
    full = preview && file;
  } catch (error) {
    // The first error says what happened. A claim that stays ends by itself after two minutes.
    await giveUp(true).catch((reason) => console.error("Upload not let go", reason));
    throw error;
  }
  if (!full) {
    await giveUp(false);
    return { refusal: "not-a-photo" };
  }
  const size = full;
  return asUser((tx) => finishUpload(tx, uploadId, claim, size));
}

/** Null when the stored file isn't what was announced. */
async function check(storage: Pick<PhotoStorage, "read">, claim: Claim, version: Version): Promise<ImageFile | null> {
  const planned = claim[version];
  const bytes = await storage.read(planned.to, planned.bytes);
  const file = bytes && readImageFile(bytes);
  return isAsPlanned(file, planned, version) ? file : null;
}
