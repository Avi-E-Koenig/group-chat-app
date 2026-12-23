import { and, asc, desc, eq, gt, inArray, isNull, lt, lte, ne, or, type SQL, sql } from "drizzle-orm";
import { PAGE_SIZE, type Row } from "../domain/chat.ts";
import {
  SEARCH_PAGE,
  type SearchFrom,
  type SearchHit,
  type SearchPage,
  type Wanted,
  wantedIn,
  withoutOthers,
} from "../domain/search.ts";
import type { ThreadSummary } from "../domain/threads.ts";
import { WINDOW_SIDE, type WindowAt, type WindowPage } from "../domain/window.ts";
import { markHidden } from "./channels.ts";
import type { Tx } from "./client.ts";
import { columns, complete, latestSeqOf, NotAMember, toRow } from "./messages.ts";
import { clubMembers, conversations, messages, profiles } from "./schema.ts";

/** Quoted, so nothing in a word can be an operator. Words are only letters and digits, and ids have no quotes either. */
const toQuery = (wanted: Wanted[]) =>
  wanted
    .map(({ word, mentions }) => `(${[`'${word}':*`, ...mentions.map((id) => `'${id}'`)].join(" | ")})`)
    .join(" & ");

/**
 * The newest messages with all of the words, in the club's conversations the user is in. Run it with `SNAPSHOT`. For a
 * club they aren't in it finds nothing, like for one that doesn't exist.
 */
export async function searchMessages(
  tx: Tx,
  viewerId: string,
  { clubId, words, from }: { clubId: string; words: string[]; from: SearchFrom | null },
): Promise<SearchPage> {
  if (words.length === 0) return { hits: [], hasMore: false };
  // Under RLS, so a name they can't see never becomes an id to look for.
  const people = await tx
    .select({ id: profiles.id, name: profiles.displayName })
    .from(clubMembers)
    .innerJoin(profiles, eq(profiles.id, clubMembers.profileId))
    .where(eq(clubMembers.clubId, clubId));
  const channels = await tx
    .select({ id: conversations.id, name: sql<string>`${conversations.name}` })
    .from(conversations)
    .where(and(eq(conversations.clubId, clubId), ne(conversations.kind, "dm")));
  const wanted = wantedIn(words, people, channels);
  const { rows: matches } = (await tx.execute(sql`
    select id from access.search_messages(
      ${clubId}, ${toQuery(wanted)}::tsquery, ${toQuery(withoutOthers(wanted, viewerId))}::tsquery,
      ${from?.createdAt ?? null}::timestamptz, ${from?.id ?? null}, ${SEARCH_PAGE + 1}
    ) as found(id)`)) as { rows: { id: string }[] };
  const ids = matches.slice(0, SEARCH_PAGE).map(({ id }) => id);
  if (ids.length === 0) return { hits: [], hasMore: false };

  const stored = await tx
    .select({ channelId: messages.conversationId, ...columns })
    .from(messages)
    .where(inArray(messages.id, ids));
  const found = stored.map(({ channelId, ...message }) => ({ channelId, row: toRow(message) }));
  const hits = new Map<string, SearchHit>();
  for (const [channelId, own] of Map.groupBy(found, (hit) => hit.channelId)) {
    const rows = own.map(({ row }) => row);
    for (const row of await markHidden(tx, channelId, rows)) hits.set(row.id, { channelId, row });
  }
  return { hits: ids.flatMap((id) => hits.get(id) ?? []), hasMore: matches.length > SEARCH_PAGE };
}

/**
 * Part of a channel or, with `threadId`, of a thread. Run it with `SNAPSHOT`. Throws the same for a message that is
 * deleted, that is somewhere else and that never was.
 */
export async function readWindow(
  tx: Tx,
  conversationId: string,
  threadId: string | null,
  at: WindowAt,
): Promise<WindowPage> {
  const latestSeq = await latestSeqOf(tx, conversationId);
  const isHere = eq(messages.conversationId, conversationId);
  if (threadId !== null) {
    const [parent] = await tx
      .select({ id: messages.id })
      .from(messages)
      .innerJoin(conversations, eq(conversations.id, messages.conversationId))
      .where(and(isHere, eq(messages.id, threadId), isNull(messages.parentId), ne(conversations.kind, "dm")));
    if (!parent) throw new NotAMember();
  }
  const scope = and(
    isHere,
    threadId === null ? isNull(messages.parentId) : or(eq(messages.id, threadId), eq(messages.parentId, threadId)),
  );
  /** One more than asked for tells whether there are others. */
  const read = async (where: SQL | undefined, count: number, isBackwards = false) => {
    const rows = await tx
      .select(columns)
      .from(messages)
      .where(and(scope, where))
      .orderBy(isBackwards ? desc(messages.seq) : asc(messages.seq))
      .limit(count + 1);
    const page = rows.slice(0, count).map(toRow);
    return { rows: isBackwards ? page.reverse() : page, hasMore: rows.length > count };
  };
  const answer = async (rows: Row[], hasOlder: boolean, hasNewer: boolean): Promise<WindowPage> => {
    const whole = await complete(tx, conversationId, rows);
    const threads = threadId === null ? await readSummaries(tx, conversationId, rows) : new Map();
    return {
      rows: whole.map((row) => (threads.has(row.id) ? { ...row, thread: threads.get(row.id) } : row)),
      ...{ hasOlder, hasNewer, latestSeq },
    };
  };

  if ("around" in at) {
    const [target] = await tx
      .select(columns)
      .from(messages)
      .where(and(scope, eq(messages.id, at.around), isNull(messages.deletedAt)));
    if (!target) throw new NotAMember();
    const older = await read(lt(messages.seq, target.seq), WINDOW_SIDE, true);
    const newer = await read(gt(messages.seq, target.seq), WINDOW_SIDE);
    return answer([...older.rows, toRow(target), ...newer.rows], older.hasMore, newer.hasMore);
  }
  if ("before" in at) {
    const { rows, hasMore } = await read(lt(messages.seq, at.before), PAGE_SIZE, true);
    return answer(rows, hasMore, true);
  }
  const { rows, hasMore } = await read(
    and(gt(messages.seq, at.after), at.upTo === undefined ? undefined : lte(messages.seq, at.upTo)),
    PAGE_SIZE,
  );
  return answer(rows, true, hasMore);
}

/** What these messages say about their threads, as `summarizeThreads` does for a channel's page. */
async function readSummaries(tx: Tx, conversationId: string, rows: Row[]): Promise<Map<string, ThreadSummary>> {
  if (rows.length === 0) return new Map();
  const byAuthor = await tx
    .select({
      parentId: sql<string>`${messages.parentId}`,
      authorId: messages.authorId,
      count: sql<number>`count(*)::integer`,
      lastAt: sql`max(${messages.createdAt})`.mapWith(messages.createdAt),
    })
    .from(messages)
    .where(
      and(
        eq(messages.conversationId, conversationId),
        isNull(messages.deletedAt),
        inArray(
          messages.parentId,
          rows.map(({ id }) => id),
        ),
      ),
    )
    .groupBy(messages.parentId, messages.authorId)
    .orderBy(desc(sql`max(${messages.seq})`));
  return new Map(
    [...Map.groupBy(byAuthor, ({ parentId }) => parentId)].map(([parentId, authors]) => [
      parentId,
      {
        count: authors.reduce((sum, { count }) => sum + count, 0),
        authorIds: authors.map(({ authorId }) => authorId),
        lastAt: authors[0]!.lastAt.toISOString(),
      },
    ]),
  );
}
