import { and, asc, desc, eq, gt, gte, inArray, isNull, lt, ne, type SQL, sql } from "drizzle-orm";
import type { PgTransactionConfig } from "drizzle-orm/pg-core";
import {
  MAX_BODY,
  MAX_NEW_LOADED,
  MAX_PAGE,
  NEW_CONTEXT,
  type Page,
  PAGE_SIZE,
  pageStart,
  type Row,
  stubOf,
  type ThreadPage,
  type ThreadUnread,
  type Unread,
} from "../domain/chat.ts";
import type { Refusal } from "../domain/club.ts";
import type { ImageType } from "../domain/image-type.ts";
import type { ChosenPhoto, SentPhoto } from "../domain/photo.ts";
import { markHidden } from "./channels.ts";
import type { Tx } from "./client.ts";
import { keepCard, readCards } from "./previews.ts";
import { attachments, conversations, messageReactions, messages, threadMembers } from "./schema.ts";

/** `readPage` needs the rows and the latest seq from one snapshot. */
export const SNAPSHOT: PgTransactionConfig = { isolationLevel: "repeatable read", accessMode: "read only" };

export const columns = {
  id: messages.id,
  seq: messages.seq,
  authorId: messages.authorId,
  body: messages.body,
  createdAt: messages.createdAt,
  clientMsgId: messages.clientMsgId,
  edited: sql<boolean>`${messages.editedAt} is not null`,
  deleted: sql<boolean>`${messages.deletedAt} is not null`,
  rev: messages.rev,
  parentId: messages.parentId,
};

type Stored = Omit<Row, "createdAt" | "parentId"> & { createdAt: Date; parentId: string | null };
export const toRow = ({ createdAt, parentId, ...stored }: Stored): Row => ({
  ...stored,
  createdAt: createdAt.toISOString(),
  ...(parentId !== null && { parentId }),
});

export class NotAMember extends Error {}

/** Sends as the current user, and stores the message once however often the client retries. */
export async function sendMessage(
  tx: Tx,
  message: {
    conversationId: string;
    clientMsgId: string;
    body: string;
    parentId?: string | null;
    photos?: ChosenPhoto[];
  },
): Promise<Written> {
  const { conversationId, clientMsgId, parentId = null, photos = [] } = message;
  const body = cleanBody(message.body, photos.length > 0);
  const ids = sql.param(photos.map(({ id }) => id));
  const descriptions = sql.param(photos.map(({ description }) => description ?? null));
  return written(
    tx,
    sql`access.send_with_photos(${conversationId}, ${clientMsgId}, ${body}, ${parentId}::text, ${ids}::text[], ${descriptions}::text[])`,
  );
}

/** A message to someone in the club. `tell` is both of them when it started a new conversation, and otherwise nobody. */
export async function sendDirect(
  tx: Tx,
  message: { clubId: string; personId: string; clientMsgId: string; body: string },
): Promise<{ refusal: Refusal } | { channelId: string; id: string; seq: number; body: string; tell: string[] }> {
  const { clubId, personId, clientMsgId } = message;
  const { rows } = (await tx.execute(sql`
    select conversation as "channelId", message as id, seq, refusal, tell
    from access.send_direct(${clubId}, ${personId}, ${clientMsgId}, ${cleanBody(message.body)})`)) as {
    rows: { channelId: string; id: string; refusal: Refusal | null; tell: string[]; seq: number }[];
  };
  if (!rows[0]) throw new NotAMember();
  const { refusal, ...sent } = rows[0];
  if (refusal) return { refusal };
  // From the database: a second try with the same `clientMsgId` finds the first message, whatever it says itself.
  const [stored] = await tx.select({ body: messages.body }).from(messages).where(eq(messages.id, sent.id));
  return { ...sent, body: stored?.body ?? "" };
}

/** Changes the user's own message, while they are in the conversation. Throws `NotAMember` for any other. */
export async function editMessage(tx: Tx, messageId: string, text: string): Promise<Written> {
  // Only what they can see counts, so this tells nobody about a message that isn't theirs.
  const hasPhotos = text.trim() === "" && (await tx.$count(attachments, eq(attachments.messageId, messageId))) > 0;
  const body = cleanBody(text, hasPhotos);
  await keepCard(tx, messageId, body);
  return written(tx, sql`access.edit_message(${messageId}, ${body})`);
}

/**
 * Erases the text and the notifications of the user's own message, or of any message for the owner and admins. What's
 * left says that it was deleted.
 */
export const deleteMessage = (tx: Tx, messageId: string): Promise<Written> =>
  written(tx, sql`access.delete_message(${messageId})`);

/** Puts the user's own reaction on a message, or takes it off. Beyond the most a message can have, it stays as it was. */
export const reactToMessage = (tx: Tx, messageId: string, emoji: string, on: boolean): Promise<Written> =>
  written(tx, sql`access.set_reaction(${messageId}, ${emoji}, ${on})`);

function cleanBody(text: string, mayBeEmpty = false): string {
  const body = text.trim();
  if ((body.length === 0 && !mayBeEmpty) || body.length > MAX_BODY)
    throw new RangeError(`A message has 1 to ${MAX_BODY} characters`);
  return body;
}

/** With its channel, which the database knows better than whoever asked. */
export type Written = Row & { channelId: string };

/** The message as one of the writing functions left it. */
async function written(tx: Tx, call: SQL): Promise<Written> {
  const [row] = await tx
    .select({
      channelId: sql<string>`done.conversation_id`,
      id: sql<string>`done.id`,
      seq: sql<number>`done.seq`,
      authorId: sql<string>`done.author_id`,
      body: sql<string>`done.body`,
      createdAt: sql`done.created_at`.mapWith(messages.createdAt),
      clientMsgId: sql<string>`done.client_msg_id`,
      edited: sql<boolean>`done.edited_at is not null`,
      deleted: sql<boolean>`done.deleted_at is not null`,
      rev: sql<number>`done.rev`,
      parentId: sql<string | null>`done.parent_id`,
    })
    .from(sql`${call} as done`);
  if (!row) throw new NotAMember();
  const { channelId, ...stored } = row;
  const [marked] = await complete(tx, channelId, [toRow(stored)]);
  return { ...marked!, channelId };
}

/**
 * What a message shows besides its own row. Every answer needs it: the browser replaces the whole message. A change
 * holds the conversation's lock until its answer is ready, so nothing can come between the row and this.
 */
export async function complete(tx: Tx, conversationId: string, rows: Row[]): Promise<Row[]> {
  const marked = await markHidden(tx, conversationId, rows);
  if (rows.length === 0) return marked;
  const ids = rows.map(({ id }) => id);
  const found = await tx
    .select({
      messageId: messageReactions.messageId,
      emoji: messageReactions.emoji,
      by: sql<
        string[]
      >`array_agg(${messageReactions.profileId} order by ${messageReactions.createdAt}, ${messageReactions.profileId})`,
    })
    .from(messageReactions)
    .where(inArray(messageReactions.messageId, ids))
    .groupBy(messageReactions.messageId, messageReactions.emoji)
    .orderBy(sql`min(${messageReactions.createdAt})`, messageReactions.emoji);
  const byMessage = Map.groupBy(found, ({ messageId }) => messageId);
  const photosOf = await readPhotos(tx, ids);
  const cards = await readCards(tx, ids);
  return marked.map((row) => {
    const reactions = byMessage.get(row.id)?.map(({ emoji, by }) => ({ emoji, by }));
    const photos = photosOf.get(row.id);
    const preview = cards.get(row.id);
    return { ...row, ...(reactions && { reactions }), ...(photos && { photos }), ...(preview && { preview }) };
  });
}

/** By message, in their order. */
async function readPhotos(tx: Tx, messageIds: string[]): Promise<Map<string, SentPhoto[]>> {
  const { messageId, id, fullType, width, height, description } = attachments;
  const found = await tx
    .select({ messageId, id, type: sql<ImageType>`${fullType}`, width, height, description })
    .from(attachments)
    .where(inArray(messageId, messageIds))
    .orderBy(attachments.position);
  const photos = new Map<string, SentPhoto[]>();
  for (const { messageId, description, ...photo } of found) {
    const inMessage = photos.get(messageId!) ?? [];
    photos.set(messageId!, [...inMessage, { ...photo, ...(description !== null && { description }) }]);
  }
  return photos;
}

/** Rows of a channel: its own messages complete, and stubs of the replies in between. */
async function completePage(tx: Tx, conversationId: string, rows: Row[]): Promise<Row[]> {
  const own = rows.filter(({ parentId }) => !parentId);
  const whole = new Map((await complete(tx, conversationId, own)).map((row) => [row.id, row]));
  return rows.map((row) => whole.get(row.id) ?? stubOf(row));
}

/** The seq of the last of the `count` channel messages before a seq, or 1 when there are fewer. */
async function seqBack(tx: Tx, conversationId: string, before: number, count: number): Promise<number> {
  const own = await tx
    .select({ seq: messages.seq })
    .from(messages)
    .where(
      and(
        eq(messages.conversationId, conversationId),
        isNull(messages.parentId),
        lt(messages.seq, before),
        // Further back doesn't fit on a page.
        gte(messages.seq, before - MAX_PAGE),
      ),
    )
    .orderBy(desc(messages.seq))
    .limit(count);
  return own.length < count ? 1 : own.at(-1)!.seq;
}

/** Where the first page begins: a page back, or further if that shows where the new messages begin. */
async function firstPageStart(tx: Tx, conversationId: string, { latestSeq, readSeq, count }: Unread): Promise<number> {
  const newest = await seqBack(tx, conversationId, latestSeq + 1, PAGE_SIZE);
  if (count === 0 || latestSeq - readSeq > MAX_PAGE) return pageStart(latestSeq, newest);
  const fresh = and(eq(messages.conversationId, conversationId), isNull(messages.parentId), gt(messages.seq, readSeq));
  if ((await tx.$count(messages, fresh)) > MAX_NEW_LOADED) return pageStart(latestSeq, newest);
  return pageStart(latestSeq, newest, await seqBack(tx, conversationId, readSeq + 1, NEW_CONTEXT));
}

/**
 * The messages after a seq, or with `after: null` the first page: the newest messages, reaching back to the first
 * unread one if that isn't too far. Oldest first. Run it with `SNAPSHOT`.
 */
export async function readPage(tx: Tx, conversationId: string, after: number | null): Promise<Page> {
  const latestSeq = await latestSeqOf(tx, conversationId);
  const [unread] = after === null ? await readUnread(tx, conversationId) : [];
  const from = unread ? await firstPageStart(tx, conversationId, unread) : (after ?? 0) + 1;
  const rows = await tx
    .select(columns)
    .from(messages)
    .where(and(eq(messages.conversationId, conversationId), gte(messages.seq, from)))
    .orderBy(asc(messages.seq))
    .limit(unread ? MAX_PAGE : PAGE_SIZE);
  return { rows: await completePage(tx, conversationId, rows.map(toRow)), latestSeq, ...(unread && { unread }) };
}

/** The page of messages just before a seq, oldest first. With `from`, everything back to there, up to `MAX_PAGE`. */
export async function readOlder(
  tx: Tx,
  conversationId: string,
  before: number,
  from: number | null = null,
): Promise<{ rows: Row[] }> {
  await latestSeqOf(tx, conversationId);
  const start = pageStart(before - 1, from ?? (await seqBack(tx, conversationId, before, PAGE_SIZE)));
  const rows = await tx
    .select(columns)
    .from(messages)
    .where(and(eq(messages.conversationId, conversationId), lt(messages.seq, before), gte(messages.seq, start)))
    .orderBy(asc(messages.seq));
  return { rows: await completePage(tx, conversationId, rows.map(toRow)) };
}

/**
 * A message and its replies. Run it with `SNAPSHOT`. Throws for everything that has no thread to show, so none of it can
 * be told from a message that doesn't exist: one in a direct message, a reply, and a deleted one without replies.
 */
export async function readThread(tx: Tx, conversationId: string, threadId: string): Promise<ThreadPage> {
  const latestSeq = await latestSeqOf(tx, conversationId);
  const inConversation = eq(messages.conversationId, conversationId);
  const [parent] = await tx
    .select(columns)
    .from(messages)
    .innerJoin(conversations, eq(conversations.id, messages.conversationId))
    .where(and(inConversation, eq(messages.id, threadId), isNull(messages.parentId), ne(conversations.kind, "dm")));
  if (!parent) throw new NotAMember();
  const replies = await tx
    .select(columns)
    .from(messages)
    .where(and(inConversation, eq(messages.parentId, threadId)))
    .orderBy(desc(messages.seq))
    .limit(MAX_PAGE + 1);
  if (parent.deleted && replies.length === 0) throw new NotAMember();
  const [mine] = await tx
    .select({ readSeq: threadMembers.lastReadSeq })
    .from(threadMembers)
    .where(eq(threadMembers.threadId, threadId));
  const shown = replies.slice(0, MAX_PAGE).reverse();
  const [first, ...rest] = await complete(tx, conversationId, [parent, ...shown].map(toRow));
  return {
    parent: first!,
    replies: rest,
    hasEarlier: replies.length > MAX_PAGE,
    latestSeq,
    readSeq: mine?.readSeq ?? null,
  };
}

/** Throws for a non-member, so an empty answer always means there is nothing there. */
export async function latestSeqOf(tx: Tx, conversationId: string): Promise<number> {
  const [conversation] = await tx
    .select({ lastSeq: conversations.lastSeq, joined: sql<boolean>`access.in_conversation(${conversations.id})` })
    .from(conversations)
    .where(eq(conversations.id, conversationId));
  if (!conversation?.joined) throw new NotAMember();
  return conversation.lastSeq;
}

/** Where the user stands in one conversation, or in all of theirs. Nothing for one they aren't in. */
export async function readUnread(tx: Tx, conversationId: string | null = null): Promise<Unread[]> {
  const rows = await tx
    .select({
      channelId: sql<string>`mine.conversation_id`,
      latestSeq: sql<number>`mine.latest_seq`,
      readSeq: sql<number>`mine.read_seq`,
      count: sql<number>`mine.unread`,
      mentions: sql<number>`mine.mentions`,
      threads: sql<ThreadUnread[] | null>`mine.threads`,
    })
    .from(sql`access.unread_with_threads(${conversationId}) as mine`);
  return rows.map(({ threads, ...unread }) => (threads ? { ...unread, threads } : unread));
}

/** The same for a thread they are in. Null too when they aren't in it. */
export async function markThreadRead(
  tx: Tx,
  threadId: string,
  upTo: number,
): Promise<{ channelId: string; seq: number } | null> {
  const [moved] = await tx
    .select({ channelId: sql<string>`moved.channel`, seq: sql<number>`moved.seq` })
    .from(sql`access.mark_thread_read(${threadId}, ${upTo}) as moved`);
  return moved ?? null;
}

/** Returns the new position, or null when nothing moved: already read, or not a member. */
export async function markRead(tx: Tx, conversationId: string, upTo: number): Promise<number | null> {
  const [moved] = await tx
    .select({ seq: sql<number>`moved.seq` })
    .from(sql`access.mark_read(${conversationId}, ${upTo}) as moved(seq)`);
  return moved?.seq ?? null;
}
