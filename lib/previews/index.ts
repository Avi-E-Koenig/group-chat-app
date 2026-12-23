import "server-only";
import { dbWithoutUser, withUser } from "@/lib/db";
import { claimUnfinished, previewsOn, readCardFiles } from "@/lib/db/previews";
import { hint } from "@/lib/realtime/server";
import { cardStorage } from "@/lib/storage";
import { codeOf, createCards } from "./cards.ts";
import { connect, resolve } from "./connect.ts";
import { createFetcher } from "./fetch.ts";
import { readOwnHosts } from "./own-hosts.ts";

export type { Preview, PreviewImage, PreviewOptions, PreviewResult, Reason } from "./fetch.ts";

/** Never throws. Takes 8 seconds at most, so it runs after the answer to whoever sent the link. */
export const fetchPreview = createFetcher({ resolve, connect: (request) => connect(request) });

let cards: ReturnType<typeof createCards> | undefined;
const getCards = () =>
  (cards ??= createCards({
    fetchPreview,
    storage: cardStorage(),
    ownHosts: readOwnHosts(process.env),
    tell: (changed) => hint({ type: "changed", ...changed }),
  }));

/**
 * Gives someone's own message the card of its first link, and tells the others. Never throws: a message without a card is
 * still a message.
 */
export async function addPreview(userId: string, message: { id: string; body: string }): Promise<void> {
  if (previewsOn()) await attempt(message.id, () => getCards().addCard((work) => withUser(userId, work), message));
}

/** Once more for each message whose card or hint never went out, for example because the server stopped. */
export async function retryPreviews(): Promise<void> {
  if (!previewsOn()) return;
  await attempt("any", async () => {
    const unfinished = await claimUnfinished(dbWithoutUser());
    await Promise.all(
      unfinished.map(({ profile, message }) =>
        attempt(message, () => getCards().retryCard((work) => withUser(profile, work), message)),
      ),
    );
  });
}

async function attempt(messageId: string, work: () => Promise<void>) {
  try {
    await work();
  } catch (error) {
    console.error(`No link preview for message ${messageId}: ${codeOf(error)}`);
  }
}

/** Links to the images of cards that work for a minute. Cards they can't see are left out. Null when there are none. */
export async function cardImageLinks(userId: string, ids: string[]) {
  const storage = previewsOn() ? cardStorage() : null;
  if (!storage) return null;
  return withUser(userId, async (tx) => {
    const files = await readCardFiles(tx, ids);
    if ("refusal" in files) return files;
    // Before the transaction ends, because a removal waits for it.
    const links = files.map(async ({ id, key, type }) => ({ id, url: await storage.signGet(key, type) }));
    return { links: await Promise.all(links) };
  });
}
