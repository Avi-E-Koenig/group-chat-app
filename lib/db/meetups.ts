import { eq, type SQL, sql } from "drizzle-orm";
import type { Meetup, MeetupDetails, MeetupRefusal } from "../domain/meetup.ts";
import type { Tx } from "./client.ts";
import { meetupGoing, meetups, notifications } from "./schema.ts";

/** `rev` goes up with every change. */
export type MeetupChange = { channelId: string; id: string; rev: number } | { refusal: MeetupRefusal };

/** Each is one database function, which decides whether they may. Null when not, or when there is no such thing. */
export const planMeetup = (tx: Tx, channelId: string, details: MeetupDetails) =>
  change(tx, sql`access.plan_meetup(${channelId}, ${values(details)})`);
export const editMeetup = (tx: Tx, meetupId: string, details: MeetupDetails) =>
  change(tx, sql`access.edit_meetup(${meetupId}, ${values(details)})`);
export const cancelMeetup = (tx: Tx, meetupId: string, reason: string) =>
  change(tx, sql`access.cancel_meetup(${meetupId}, ${reason})`);
/** For the user alone, by anyone in the channel. */
export const setGoing = (tx: Tx, meetupId: string, on: boolean) =>
  change(tx, sql`access.set_going(${meetupId}, ${on})`);

/** They have seen the changes to the channel's meet-ups up to that time. Answers with who that is. */
export async function seeMeetups(tx: Tx, channelId: string, upTo: string): Promise<string[]> {
  const { rows } = (await tx.execute(
    sql`select access.see_meetups(${channelId}, ${upTo}::timestamptz), access.me() as me`,
  )) as { rows: { me: string }[] };
  return rows.map(({ me }) => me);
}

const values = ({ title, place, measure, startsLocal, timeZone }: MeetupDetails) =>
  sql`${title}, ${place}, ${measure}, ${startsLocal}::timestamp, ${timeZone}`;

async function change(tx: Tx, call: SQL): Promise<MeetupChange | null> {
  const { rows } = (await tx.execute(sql`select * from ${call}`)) as {
    rows: { meetup: string; channel: string; rev: number; refusal: MeetupRefusal | null }[];
  };
  const [row] = rows;
  if (!row) return null;
  return row.refusal ? { refusal: row.refusal } : { channelId: row.channel, id: row.meetup, rev: row.rev };
}

/** The current one of every channel the user is in, by channel. RLS leaves out all others. */
export async function readMeetups(tx: Tx): Promise<Map<string, Meetup>> {
  const rows = await tx
    .select({
      channelId: meetups.conversationId,
      id: meetups.id,
      title: meetups.title,
      place: meetups.place,
      measure: meetups.measure,
      startsLocal: sql<string>`to_char(${meetups.startsLocal}, 'YYYY-MM-DD"T"HH24:MI')`,
      timeZone: meetups.timeZone,
      startsAt: sql`${meetups.startsLocal} at time zone ${meetups.timeZone}`.mapWith(meetups.createdAt),
      organizerId: meetups.organizerId,
      goingIds: sql<string[]>`array(
        select ${meetupGoing.profileId} from ${meetupGoing}
        where ${meetupGoing.meetupId} = ${meetups.id}
        order by ${meetupGoing.createdAt}, ${meetupGoing.profileId}
      )`,
      canceledReason: meetups.canceledReason,
      rev: meetups.rev,
      // In the same query, or it could belong to a newer version than the rest. RLS leaves only their own.
      newsAt: sql`(
        select max(${notifications.createdAt}) from ${notifications}
        where ${notifications.conversationId} = ${meetups.conversationId}
          and ${notifications.meetupId} is not null and ${notifications.seenAt} is null
      )`.mapWith(notifications.createdAt) as SQL<Date | null>,
      newsRows: sql<{ all: number; canceled: number }>`(
        select json_build_object('all', count(*), 'canceled', count(*) filter (
          where ${notifications.kind} = 'meetup_canceled'
        )) from ${notifications}
        where ${notifications.conversationId} = ${meetups.conversationId}
          and ${notifications.meetupId} is not null and ${notifications.seenAt} is null
      )`,
    })
    .from(meetups)
    .where(eq(meetups.isCurrent, true));
  return new Map(
    rows.map(({ channelId, startsAt, newsAt, newsRows, ...meetup }) => [
      channelId,
      {
        ...meetup,
        startsAt: startsAt.toISOString(),
        ...(newsAt && {
          newsAt: newsAt.toISOString(),
          newsRows,
          news: newsRows.canceled > 0 ? ("canceled" as const) : ("changed" as const),
        }),
      },
    ]),
  );
}
