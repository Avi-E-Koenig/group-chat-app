import { and, asc, desc, eq, gte, inArray, lt, type SQL, sql } from "drizzle-orm";
import type { PgTransactionConfig } from "drizzle-orm/pg-core";
import { firstPageStart, MAX_BODY, MAX_PAGE, type Page, PAGE_SIZE, type Row, type Unread } from "../domain/chat.ts";
import type { Refusal } from "../domain/club.ts";
import { markHidden } from "./channels.ts";
import type { Tx } from "./client.ts";
import { conversations, messageReactions, messages } from "./schema.ts";

/** `readPage` needs the rows and the latest seq from one snapshot. */
export const SNAPSHOT: PgTransactionConfig = { isolationLevel: "repeatable read", accessMode: "read only" };

const columns = {
  id: messages.id,
  seq: messages.seq,
  authorId: messages.authorId,
  body: messages.body,
  createdAt: messages.createdAt,
  clientMsgId: messages.clientMsgId,
  edited: sql<boolean>`${messages.editedAt} is not null`,
  deleted: sql<boolean>`${messages.deletedAt} is not null`,
  rev: messages.rev,
};

const toRow = (stored: Omit<Row, "createdAt"> & { createdAt: Date }): Row => ({
  ...stored,
  createdAt: stored.createdAt.toISOString(),
});

export class NotAMember extends Error {}

/** Sends as the current user, and stores the message once however often the client retries. */
export async function sendMessage(
  tx: Tx,
  message: { conversationId: string; clientMsgId: string; body: string },
): Promise<Written> {
  const body = cleanBody(message.body);
  return written(tx, sql`access.send_message(${message.conversationId}, ${message.clientMsgId}, ${body})`);
}

/** A message to someone in the club. `tell` is both of them when it started a new conversation, and otherwise nobody. */
export async function sendDirect(
  tx: Tx,
  message: { clubId: string; personId: string; clientMsgId: string; body: string },
): Promise<{ refusal: Refusal } | { channelId: string; id: string; seq: number; tell: string[] }> {
  const { clubId, personId, clientMsgId } = message;
  const { rows } = (await tx.execute(sql`
    select conversation as "channelId", message as id, seq, refusal, tell
    from access.send_direct(${clubId}, ${personId}, ${clientMsgId}, ${cleanBody(message.body)})`)) as {
    rows: { channelId: string; id: string; refusal: Refusal | null; tell: string[]; seq: number }[];
  };
  if (!rows[0]) throw new NotAMember();
  const { refusal, ...sent } = rows[0];
  return refusal ? { refusal } : sent;
}

/** Changes the user's own message, while they are in the conversation. Throws `NotAMember` for any other. */
export const editMessage = (tx: Tx, messageId: string, body: string): Promise<Written> =>
  written(tx, sql`access.edit_message(${messageId}, ${cleanBody(body)})`);

/**
 * Erases the text and the notifications of the user's own message, or of any message for the owner and admins. What's
 * left says that it was deleted.
 */
export const deleteMessage = (tx: Tx, messageId: string): Promise<Written> =>
  written(tx, sql`access.delete_message(${messageId})`);

/** Puts the user's own reaction on a message, or takes it off. Beyond the most a message can have, it stays as it was. */
export const reactToMessage = (tx: Tx, messageId: string, emoji: string, on: boolean): Promise<Written> =>
  written(tx, sql`access.set_reaction(${messageId}, ${emoji}, ${on})`);

function cleanBody(text: string): string {
  const body = text.trim();
  if (body.length === 0 || body.length > MAX_BODY) throw new RangeError(`A message has 1 to ${MAX_BODY} characters`);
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
async function complete(tx: Tx, conversationId: string, rows: Row[]): Promise<Row[]> {
  const marked = await markHidden(tx, conversationId, rows);
  if (rows.length === 0) return marked;
  const found = await tx
    .select({
      messageId: messageReactions.messageId,
      emoji: messageReactions.emoji,
      by: sql<
        string[]
      >`array_agg(${messageReactions.profileId} order by ${messageReactions.createdAt}, ${messageReactions.profileId})`,
    })
    .from(messageReactions)
    .where(
      inArray(
        messageReactions.messageId,
        rows.map(({ id }) => id),
      ),
    )
    .groupBy(messageReactions.messageId, messageReactions.emoji)
    .orderBy(sql`min(${messageReactions.createdAt})`, messageReactions.emoji);
  const byMessage = Map.groupBy(found, ({ messageId }) => messageId);
  return marked.map((row) => {
    const reactions = byMessage.get(row.id)?.map(({ emoji, by }) => ({ emoji, by }));
    return reactions ? { ...row, reactions } : row;
  });
}

/**
 * The messages after a seq, or with `after: null` the first page: the newest messages, reaching back to the first
 * unread one if that isn't too far. Oldest first. Run it with `SNAPSHOT`.
 */
export async function readPage(tx: Tx, conversationId: string, after: number | null): Promise<Page> {
  const latestSeq = await latestSeqOf(tx, conversationId);
  const [unread] = after === null ? await readUnread(tx, conversationId) : [];
  const from = unread ? firstPageStart(unread) : (after ?? 0) + 1;
  const rows = await tx
    .select(columns)
    .from(messages)
    .where(and(eq(messages.conversationId, conversationId), gte(messages.seq, from)))
    .orderBy(asc(messages.seq))
    .limit(unread ? MAX_PAGE : PAGE_SIZE);
  return { rows: await complete(tx, conversationId, rows.map(toRow)), latestSeq, ...(unread && { unread }) };
}

/** The page of messages just before a seq, oldest first. With `from`, everything back to there, up to `MAX_PAGE`. */
export async function readOlder(
  tx: Tx,
  conversationId: string,
  before: number,
  from: number | null = null,
): Promise<{ rows: Row[] }> {
  await latestSeqOf(tx, conversationId);
  const rows = await tx
    .select(columns)
    .from(messages)
    .where(and(eq(messages.conversationId, conversationId), lt(messages.seq, before), gte(messages.seq, from ?? 1)))
    .orderBy(desc(messages.seq))
    .limit(from === null ? PAGE_SIZE : MAX_PAGE);
  return { rows: await complete(tx, conversationId, rows.reverse().map(toRow)) };
}

/** Throws for a non-member, so an empty answer always means there is nothing there. */
async function latestSeqOf(tx: Tx, conversationId: string): Promise<number> {
  const [conversation] = await tx
    .select({ lastSeq: conversations.lastSeq, joined: sql<boolean>`access.in_conversation(${conversations.id})` })
    .from(conversations)
    .where(eq(conversations.id, conversationId));
  if (!conversation?.joined) throw new NotAMember();
  return conversation.lastSeq;
}

/** Where the user stands in one conversation, or in all of theirs. Nothing for one they aren't in. */
export async function readUnread(tx: Tx, conversationId: string | null = null): Promise<Unread[]> {
  return tx
    .select({
      channelId: sql<string>`mine.conversation_id`,
      latestSeq: sql<number>`mine.latest_seq`,
      readSeq: sql<number>`mine.read_seq`,
      count: sql<number>`mine.unread`,
      mentions: sql<number>`mine.mentions`,
    })
    .from(sql`access.unread(${conversationId}) as mine`);
}

/** Returns the new position, or null when nothing moved: already read, or not a member. */
export async function markRead(tx: Tx, conversationId: string, upTo: number): Promise<number | null> {
  const [moved] = await tx
    .select({ seq: sql<number>`moved.seq` })
    .from(sql`access.mark_read(${conversationId}, ${upTo}) as moved(seq)`);
  return moved?.seq ?? null;
}
