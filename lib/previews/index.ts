import "server-only";
import { withUser } from "@/lib/db";
import { previewsOn, readCardFiles } from "@/lib/db/previews";
import { cardStorage } from "@/lib/storage";
import { createCards } from "./cards.ts";
import { connect, resolve } from "./connect.ts";
import { createFetcher } from "./fetch.ts";
import { readOwnHosts } from "./own-hosts.ts";

export type { Preview, PreviewImage, PreviewOptions, PreviewResult, Reason } from "./fetch.ts";

/** Never throws. Takes 8 seconds at most, so it runs after the answer to whoever sent the link. */
export const fetchPreview = createFetcher({ resolve, connect: (request) => connect(request) });

let addCard: ReturnType<typeof createCards> | undefined;

/**
 * Gives someone's own message the card of its first link, and returns the message when there is something new to see.
 * Never throws: a message without a card is still a message.
 */
export async function previewLink(userId: string, message: { id: string; body: string }) {
  if (!previewsOn()) return null;
  try {
    addCard ??= createCards({ fetchPreview, storage: cardStorage(), ownHosts: readOwnHosts(process.env) });
    return await addCard((work) => withUser(userId, work), message);
  } catch (error) {
    console.error("Link preview not made", error);
    return null;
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
