import { createHash } from "node:crypto";
import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import type { ImageType } from "../domain/image-type.ts";
import { firstLink, type LinkPreview } from "../domain/links.ts";
import type { PhotoRefusal } from "../domain/photo.ts";
import type { Database, Tx } from "./client.ts";
import { messagePreviews, messages } from "./schema.ts";

/** Off by default. Without it nothing is fetched and no card is read, and what is stored stays. */
export const previewsOn = () => process.env.LINK_PREVIEWS_ON === "true";

/** The database never gets the address: it may hold a secret, and what was found outlives the message. */
export const hashOf = (link: string) => createHash("sha256").update(link).digest("hex");

/** The cards of these messages. */
export async function readCards(tx: Tx, messageIds: string[]): Promise<Map<string, LinkPreview>> {
  if (messageIds.length === 0 || !previewsOn()) return new Map();
  const { messageId, id, title, description, siteName, imageWidth, imageHeight, isShown } = messagePreviews;
  const rows = await tx
    .select({ messageId, id, title, description, siteName, width: imageWidth, height: imageHeight })
    .from(messagePreviews)
    .where(and(inArray(messageId, messageIds), eq(isShown, true)));
  return new Map(
    rows.map(({ messageId, width, height, ...card }) => [
      messageId,
      { ...card, image: width !== null && height !== null ? { width, height } : null },
    ]),
  );
}

/** Call it before the message changes, in the same transaction. Its card goes unless the first link stays the same. */
export async function keepCard(tx: Tx, messageId: string, newBody: string): Promise<void> {
  const link = firstLink(newBody, []);
  await tx.execute(sql`select access.keep_card(${messageId}, ${link && hashOf(link)}, ${newBody})`);
}

export type Step =
  { step: "fetch"; preview: string } | { step: "wait" } | { step: "ready" | "failed"; preview: string; took: number };

/** What to do about the first link of their own message. Null when it is too much, or not theirs. */
export async function startPreview(tx: Tx, messageId: string, hash: string): Promise<Step | null> {
  const [step] = await call<Step>(tx, sql`access.start_preview(${messageId}, ${hash})`);
  return step ?? null;
}

export type StoredImage = { type: ImageType; bytes: number; width: number; height: number };

/** Where to store the image of a link that is being fetched. Null when it can't be. */
export async function planLinkImage(tx: Tx, preview: string, image: StoredImage) {
  const { type, bytes, width, height } = image;
  const [row] = await call<{ key: string | null }>(
    tx,
    sql`access.plan_link_image(${preview}, ${type}, ${bytes}, ${width}, ${height}) as planned(key)`,
  );
  return row?.key ?? null;
}

type Text = Pick<LinkPreview, "title" | "description" | "siteName">;

/** With `null`, that there was nothing to show. */
export async function finishPreview(tx: Tx, preview: string, text: Text | null, hasImage: boolean): Promise<void> {
  const { title = null, description = null, siteName = null } = text ?? {};
  await tx.execute(sql`select access.finish_preview(${preview}, ${title}, ${description}, ${siteName}, ${hasImage})`);
}

/** Null when the message is gone or doesn't say `body` any more, or has this card already. */
export async function planCard(tx: Tx, messageId: string, body: string, preview: string) {
  const [row] = await call<{ card: string; from_key: string | null; to_key: string | null }>(
    tx,
    sql`access.plan_card(${messageId}, ${body}, ${preview})`,
  );
  if (!row) return null;
  const { card, from_key: from, to_key: to } = row;
  return { card, image: from !== null && to !== null ? { from, to } : null };
}

/** The message that everyone should look at again, or null when it was changed or deleted meanwhile. */
export async function showCard(tx: Tx, card: string, hasImage: boolean) {
  const [row] = await call<{ conversation_id: string; id: string; seq: number }>(
    tx,
    sql`access.show_card(${card}, ${hasImage})`,
  );
  return row ? { channelId: row.conversation_id, id: row.id, seq: row.seq } : null;
}

/** Nothing is left to do for this link. */
export async function endPreview(tx: Tx, messageId: string, hash: string): Promise<void> {
  await tx.execute(sql`select access.end_preview(${messageId}, ${hash})`);
}

/** Messages whose link was never finished, and who wrote them. Acts for nobody, and never answers with one twice. */
export async function claimUnfinished(db: Database): Promise<{ profile: string; message: string }[]> {
  return call(db, sql`access.claim_unfinished_previews()`);
}

/** What to try again with. Null when the message is gone or they can't see it any more. */
export async function readForRetry(tx: Tx, messageId: string) {
  const [row] = await tx
    .select({ id: messages.id, body: messages.body, channelId: messages.conversationId, seq: messages.seq })
    .from(messages)
    .where(and(eq(messages.id, messageId), isNull(messages.deletedAt)));
  return row ? { ...row, hasCard: (await readCards(tx, [messageId])).size > 0 } : null;
}

/** The files behind the cards they may see. Like `readPhotoFiles`: sign the links before the transaction ends. */
export async function readCardFiles(
  tx: Tx,
  ids: string[],
): Promise<{ id: string; key: string; type: ImageType }[] | { refusal: PhotoRefusal }> {
  const rows = await call<{ card: string; key: string; type: ImageType; refusal: PhotoRefusal | null }>(
    tx,
    sql`access.card_links(${sql.param(ids)}::text[])`,
  );
  if (rows[0]?.refusal) return { refusal: rows[0].refusal };
  return rows.map(({ card, key, type }) => ({ id: card, key, type }));
}

/** Ends what is too old or was never finished. Acts for nobody. */
export async function sweepPreviews(db: Database): Promise<void> {
  await db.execute(sql`select access.sweep_previews()`);
}

async function call<Row>(tx: Pick<Tx, "execute">, name: ReturnType<typeof sql>): Promise<Row[]> {
  return ((await tx.execute(sql`select * from ${name}`)) as unknown as { rows: Row[] }).rows;
}
