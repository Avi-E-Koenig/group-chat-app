import { type SQL, sql } from "drizzle-orm";
import type { Row } from "../domain/chat.ts";
import type { ChannelDetails, Refusal } from "../domain/club.ts";
import type { Tx } from "./client.ts";

/** `tell` is everyone whose list of channels looks different now. */
export type ChannelChange = { channelId: string; tell: string[] } | { refusal: Refusal };

/** Each is one database function, which decides whether they may. Null when not, or when there is no such channel. */
export const createChannel = (tx: Tx, clubId: string, { name, topic }: ChannelDetails, isPrivate: boolean) =>
  change(tx, sql`access.create_channel(${clubId}, ${name}, ${topic}, ${isPrivate})`);
export const editChannel = (tx: Tx, channelId: string, { name, topic }: ChannelDetails) =>
  change(tx, sql`access.edit_channel(${channelId}, ${name}, ${topic})`);
export const deleteChannel = (tx: Tx, channelId: string) => change(tx, sql`access.delete_channel(${channelId})`);
/** Yourself into a public channel, or someone from the club into one you are in. */
export const addToChannel = (tx: Tx, channelId: string, personId: string) =>
  change(tx, sql`access.add_to_channel(${channelId}, ${personId})`);
/** Leaving, or taking someone out. */
export const removeFromChannel = (tx: Tx, channelId: string, personId: string) =>
  change(tx, sql`access.remove_from_channel(${channelId}, ${personId})`);

async function change(tx: Tx, call: SQL): Promise<ChannelChange | null> {
  const { rows } = (await tx.execute(sql`select * from ${call}`)) as {
    rows: { channel: string | null; refusal: Refusal | null; tell: string[] | null }[];
  };
  const [row] = rows;
  if (!row) return null;
  return row.refusal ? { refusal: row.refusal } : { channelId: row.channel!, tell: [...new Set(row.tell)] };
}

/** Marks which mentions are of private channels the user isn't in, so they show as that and not as deleted ones. */
export async function markHidden<Message extends Row>(
  tx: Tx,
  conversationId: string,
  rows: Message[],
): Promise<Message[]> {
  const mentioned = new Map(
    rows.map(({ id, body }) => [id, [...body.matchAll(/<#([\w-]+)>/g)].map(([, found]) => found!)]),
  );
  const all = [...new Set([...mentioned.values()].flat())];
  if (all.length === 0) return rows;
  const hidden = (await tx.execute(
    sql`select id from access.hidden_channels(${conversationId}, ${sql.param(all)}::text[]) as found(id)`,
  )) as { rows: { id: string }[] };
  const ids = new Set(hidden.rows.map(({ id }) => id));
  return rows.map((row) => {
    const own = mentioned.get(row.id)!.filter((id) => ids.has(id));
    return own.length > 0 ? { ...row, hiddenChannels: own } : row;
  });
}
