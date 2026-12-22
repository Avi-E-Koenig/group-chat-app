import { and, asc, desc, eq, gt, lt, sql } from "drizzle-orm";
import type { PgTransactionConfig } from "drizzle-orm/pg-core";
import { MAX_BODY, PAGE_SIZE, type Row } from "../domain/chat.ts";
import type { Tx } from "./client.ts";
import { conversations, messages } from "./schema.ts";

/** `readPage` needs the rows and the latest seq from one snapshot. */
export const SNAPSHOT: PgTransactionConfig = { isolationLevel: "repeatable read", accessMode: "read only" };

const columns = {
  id: messages.id,
  seq: messages.seq,
  authorId: messages.authorId,
  body: messages.body,
  createdAt: messages.createdAt,
  clientMsgId: messages.clientMsgId,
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
): Promise<Row> {
  const body = message.body.trim();
  if (body.length === 0 || body.length > MAX_BODY) throw new RangeError(`A message has 1 to ${MAX_BODY} characters`);
  const [row] = await tx
    .select({
      id: sql<string>`sent.id`,
      seq: sql<number>`sent.seq`,
      authorId: sql<string>`sent.author_id`,
      body: sql<string>`sent.body`,
      createdAt: sql`sent.created_at`.mapWith(messages.createdAt),
      clientMsgId: sql<string>`sent.client_msg_id`,
    })
    .from(sql`access.send_message(${message.conversationId}, ${message.clientMsgId}, ${body}) as sent`);
  if (!row) throw new NotAMember();
  return toRow(row);
}

/** The newest page, or the messages after a seq, oldest first either way. Run it with `SNAPSHOT`. */
export async function readPage(
  tx: Tx,
  conversationId: string,
  after: number | null,
): Promise<{ rows: Row[]; latestSeq: number }> {
  const latestSeq = await latestSeqOf(tx, conversationId);
  const inConversation = eq(messages.conversationId, conversationId);
  const query = tx.select(columns).from(messages).limit(PAGE_SIZE);
  const rows =
    after === null
      ? (await query.where(inConversation).orderBy(desc(messages.seq))).reverse()
      : await query.where(and(inConversation, gt(messages.seq, after))).orderBy(asc(messages.seq));
  return { rows: rows.map(toRow), latestSeq };
}

/** Up to a page of messages just before a seq, oldest first. */
export async function readOlder(tx: Tx, conversationId: string, before: number): Promise<{ rows: Row[] }> {
  await latestSeqOf(tx, conversationId);
  const rows = await tx
    .select(columns)
    .from(messages)
    .where(and(eq(messages.conversationId, conversationId), lt(messages.seq, before)))
    .orderBy(desc(messages.seq))
    .limit(PAGE_SIZE);
  return { rows: rows.reverse().map(toRow) };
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
