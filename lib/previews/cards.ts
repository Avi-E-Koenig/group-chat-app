import type { Tx } from "../db/client.ts";
import {
  endPreview,
  finishPreview,
  hashOf,
  planCard,
  planLinkImage,
  readForRetry,
  showCard,
  startPreview,
} from "../db/previews.ts";
import { readImageFile } from "../domain/image-file.ts";
import { imageTypeOf } from "../domain/image-type.ts";
import { firstLink } from "../domain/links.ts";
import type { PhotoStorage } from "../storage/s3.ts";
import type { createFetcher, PreviewImage } from "./fetch.ts";

/** One transaction as whoever sent the message. */
export type AsUser = <T>(work: (tx: Tx) => Promise<T>) => Promise<T>;
export type CardStorage = Pick<PhotoStorage, "write" | "copy">;

type Changed = NonNullable<Awaited<ReturnType<typeof showCard>>>;

type Message = { id: string; body: string };

type Options = {
  fetchPreview: ReturnType<typeof createFetcher>;
  /** Null where there is none. Then cards have no image. */
  storage: CardStorage | null;
  ownHosts: string[];
  /** Tells everyone who has the message open. False when it couldn't, and then the next sweep tries again. */
  tell: (changed: Changed) => Promise<boolean>;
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
 * page is fetched or a file is stored. If it throws or ends halfway, `retryCard` can do the rest.
 */
export function createCards({
  fetchPreview,
  storage,
  ownHosts,
  tell,
  sleep = (ms) => new Promise((done) => setTimeout(done, ms)),
  now = () => performance.now(),
}: Options) {
  async function fetchFor(asUser: AsUser, link: string, preview: string) {
    const result = await fetchPreview(link, { imageType: imageTypeOf, ownHosts });
    if (!result.ok) return asUser((tx) => finishPreview(tx, preview, null, false));
    const { image, ...text } = result.preview;
    const hasImage = image !== null && (await storeImage(asUser, preview, image));
    await asUser((tx) => finishPreview(tx, preview, text, hasImage));
  }

  async function storeImage(asUser: AsUser, preview: string, { bytes }: PreviewImage) {
    const file = storage && readImageFile(bytes);
    // As with photos, nobody gets one that may say where it was taken.
    if (!file || file.tellsPlace || Math.max(file.width, file.height) > MAX_SIDE) return false;
    const { type, width, height } = file;
    const image = { type, width, height, bytes: bytes.length };
    const key = await asUser((tx) => planLinkImage(tx, preview, image));
    return key !== null && succeeds("Preview image not stored", () => storage.write(key, bytes, type));
  }

  async function makeCard(asUser: AsUser, message: Message, link: string, hash: string): Promise<Changed | null> {
    const started = now();
    for (;;) {
      const step = await asUser((tx) => startPreview(tx, message.id, hash));
      if (!step) return null;
      if (now() - started > GIVE_UP_MS) throw new Error("Nobody finished this link");
      if (step.step === "fetch") {
        await fetchFor(asUser, link, step.preview);
      } else if (step.step === "wait") {
        await sleep(LOOK_AGAIN_MS);
      } else {
        // As long as if nobody had fetched it before.
        const early = step.took - (now() - started);
        if (early > 0) await sleep(early);
        if (step.step === "failed") return null;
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
  }

  async function finish(asUser: AsUser, messageId: string, hash: string, changed: Changed | null) {
    if (!changed || (await tell(changed))) await asUser((tx) => endPreview(tx, messageId, hash));
  }

  async function addCard(asUser: AsUser, message: Message): Promise<void> {
    const link = firstLink(message.body, ownHosts);
    if (!link) return;
    const hash = hashOf(link);
    await finish(asUser, message.id, hash, await makeCard(asUser, message, link, hash));
  }

  /** For a message whose card or hint never went out. It may have changed since, so it is read again. */
  async function retryCard(asUser: AsUser, messageId: string): Promise<void> {
    const message = await asUser((tx) => readForRetry(tx, messageId));
    const link = message && firstLink(message.body, ownHosts);
    if (!link) return;
    const { id, channelId, seq, hasCard } = message;
    if (hasCard) await finish(asUser, id, hashOf(link), { id, channelId, seq });
    else await addCard(asUser, message);
  }

  return { addCard, retryCard };
}

/** Enough to look an error up. Drizzle's own text has everything the query was given, such as the message. */
export function codeOf(error: unknown): string {
  for (let at = error; at instanceof Error; at = at.cause) {
    if ("code" in at && typeof at.code === "string") return at.code;
  }
  return error instanceof Error ? error.name : "unknown";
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
