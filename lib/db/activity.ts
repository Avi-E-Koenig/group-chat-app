import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { ACTIVITY_PAGE, type Activity, type ActivityFrom, type ActivityPage } from "../domain/activity.ts";
import type { Row } from "../domain/chat.ts";
import { markHidden } from "./channels.ts";
import type { Tx } from "./client.ts";
import { columns, toRow } from "./messages.ts";
import { meetups, messages, notifications } from "./schema.ts";

/**
 * What was about the user, from all of their clubs, the newest first. Run it with `SNAPSHOT`. RLS checks each row, its
 * message and its meet-up against the conversations they are in now, so nothing is left of one they have lost.
 */
export async function readActivity(tx: Tx, from: ActivityFrom | null): Promise<ActivityPage> {
  const told = await tx
    .select({
      id: notifications.id,
      kind: notifications.kind,
      channelId: notifications.conversationId,
      messageId: notifications.messageId,
      meetupId: notifications.meetupId,
      seenAt: notifications.seenAt,
      createdAt: notifications.createdAt,
    })
    .from(notifications)
    .where(
      from
        ? sql`(${notifications.createdAt}, ${notifications.id}) < (${from.createdAt}::timestamptz, ${from.id})`
        : undefined,
    )
    .orderBy(desc(notifications.createdAt), desc(notifications.id))
    .limit(ACTIVITY_PAGE + 1);
  const page = told.slice(0, ACTIVITY_PAGE);
  const rows = await readRows(
    tx,
    page.flatMap(({ messageId }) => messageId ?? []),
  );
  const planned = await readPlanned(
    tx,
    page.flatMap(({ meetupId }) => meetupId ?? []),
  );
  const items = page.flatMap(({ id, kind, channelId, messageId, meetupId, seenAt, createdAt }): Activity[] => {
    const item = { id, channelId, createdAt: createdAt.toISOString() };
    if (kind === "mention" || kind === "reply") {
      const row = rows.get(messageId!);
      return row ? [{ ...item, kind, row }] : [];
    }
    return [{ ...item, kind, meetup: planned.get(meetupId!) ?? null, seen: seenAt !== null }];
  });
  return { items, hasMore: told.length > ACTIVITY_PAGE };
}

async function readRows(tx: Tx, ids: string[]): Promise<Map<string, Row>> {
  if (ids.length === 0) return new Map();
  const stored = await tx
    .select({ channelId: messages.conversationId, ...columns })
    .from(messages)
    .where(and(inArray(messages.id, ids), isNull(messages.deletedAt)));
  const found = stored.map(({ channelId, ...message }) => ({ channelId, row: toRow(message) }));
  const rows = new Map<string, Row>();
  for (const [channelId, own] of Map.groupBy(found, (item) => item.channelId)) {
    const inChannel = own.map(({ row }) => row);
    for (const row of await markHidden(tx, channelId, inChannel)) rows.set(row.id, row);
  }
  return rows;
}

async function readPlanned(tx: Tx, ids: string[]) {
  if (ids.length === 0) return new Map();
  const planned = await tx
    .select({
      id: meetups.id,
      title: meetups.title,
      place: meetups.place,
      canceledReason: meetups.canceledReason,
      startsLocal: sql<string>`to_char(${meetups.startsLocal}, 'YYYY-MM-DD"T"HH24:MI')`,
      timeZone: meetups.timeZone,
      startsAt: sql`${meetups.startsLocal} at time zone ${meetups.timeZone}`.mapWith(meetups.createdAt),
    })
    .from(meetups)
    .where(and(inArray(meetups.id, ids), eq(meetups.isCurrent, true)));
  return new Map(
    planned.map(({ id, startsAt, ...meetup }) => [id, { ...meetup, startsAt: startsAt.toISOString() }] as const),
  );
}
