import type { Tx } from "../db/client.ts";
import { finishPreview, hashOf, planCard, planLinkImage, showCard, startPreview } from "../db/previews.ts";
import { readImageFile } from "../domain/image-file.ts";
import { imageTypeOf } from "../domain/image-type.ts";
import { firstLink } from "../domain/links.ts";
import type { PhotoStorage } from "../storage/s3.ts";
import type { createFetcher, PreviewImage } from "./fetch.ts";

/** One transaction as whoever sent the message. */
export type AsUser = <T>(work: (tx: Tx) => Promise<T>) => Promise<T>;
export type CardStorage = Pick<PhotoStorage, "write" | "copy">;

type Options = {
  fetchPreview: ReturnType<typeof createFetcher>;
  /** Null where there is none. Then cards have no image. */
  storage: CardStorage | null;
  ownHosts: string[];
  sleep?: (ms: number) => Promise<unknown>;
  now?: () => number;
};

const LOOK_AGAIN_MS = 500;
/** Longer than anyone may take to fetch a page, so there is time for another try after a crash. */
const GIVE_UP_MS = 45_000;
/** A small file can unpack to a picture that is too much for a phone. */
const MAX_SIDE = 5000;

/**
 * Gives a message the card of its first link. Runs after the answer to whoever sent it. No transaction is open while a
 * page is fetched or a file is stored. Returns the message once everyone may see the card, or else null.
 */
export function createCards({
  fetchPreview,
  storage,
  ownHosts,
  sleep = (ms) => new Promise((done) => setTimeout(done, ms)),
  now = () => performance.now(),
}: Options) {
  async function fetchFor(asUser: AsUser, messageId: string, link: string, preview: string) {
    const result = await fetchPreview(link, { imageType: imageTypeOf, ownHosts });
    if (!result.ok) return asUser((tx) => finishPreview(tx, preview, null, false));
    const { image, ...text } = result.preview;
    const hasImage = image !== null && (await storeImage(asUser, messageId, preview, image));
    await asUser((tx) => finishPreview(tx, preview, text, hasImage));
  }

  async function storeImage(asUser: AsUser, messageId: string, preview: string, { bytes }: PreviewImage) {
    const file = storage && readImageFile(bytes);
    if (!file || Math.max(file.width, file.height) > MAX_SIDE) return false;
    const { type, width, height } = file;
    const image = { type, width, height, bytes: bytes.length };
    const key = await asUser((tx) => planLinkImage(tx, preview, messageId, image));
    return key !== null && succeeds("Preview image not stored", () => storage.write(key, bytes, type));
  }

  return async function addCard(asUser: AsUser, message: { id: string; body: string }) {
    const link = firstLink(message.body, ownHosts);
    if (!link) return null;
    const hash = hashOf(link);
    const started = now();

    for (;;) {
      const step = await asUser((tx) => startPreview(tx, message.id, hash));
      if (!step || now() - started > GIVE_UP_MS) return null;
      if (step.step === "fetch") {
        await fetchFor(asUser, message.id, link, step.preview);
      } else if (step.step === "wait") {
        await sleep(LOOK_AGAIN_MS);
      } else {
        // As long as if nobody had fetched it before.
        const early = step.took - (now() - started);
        if (early > 0) await sleep(early);
        const card = await asUser((tx) => planCard(tx, message.id, message.body, step.preview));
        if (!card) return null;
        const { image } = card;
        const hasImage =
          image !== null &&
          storage !== null &&
          (await succeeds("Preview image not copied", () => storage.copy(image.from, image.to)));
        return asUser((tx) => showCard(tx, card.card, hasImage));
      }
    }
  };
}

/** A card is worth having without its image. */
async function succeeds(what: string, work: () => Promise<boolean | void>): Promise<boolean> {
  try {
    return (await work()) !== false;
  } catch (error) {
    console.error(what, error);
    return false;
  }
}
