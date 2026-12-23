import { type SQL, sql } from "drizzle-orm";
import type { Level, QuietHours } from "../domain/notify.ts";
import type { Tx } from "./client.ts";
import { quietHours } from "./schema.ts";

/** `owner` is whose setting changed, which is always the user. Null when they may not, or there is no such thing. */
type SettingChange = { owner: string } | null;

export const setLevel = (tx: Tx, conversationId: string, level: Level) =>
  change(tx, sql`access.set_level(${conversationId}, ${level})`);
export const setClubMuted = (tx: Tx, clubId: string, on: boolean) =>
  change(tx, sql`access.set_club_mute(${clubId}, ${on})`);
/** Null for none. */
export const setQuietHours = (tx: Tx, hours: QuietHours | null) =>
  change(
    tx,
    sql`access.set_quiet_hours(${hours?.starts ?? null}::time, ${hours?.ends ?? null}::time, ${hours?.timeZone ?? null})`,
  );

async function change(tx: Tx, call: SQL): Promise<SettingChange> {
  const { rows } = (await tx.execute(sql`select ${call} as owner`)) as { rows: { owner: string | null }[] };
  const owner = rows[0]?.owner;
  return owner ? { owner } : null;
}

/** The user's own: RLS leaves nobody else's. */
export async function readQuietHours(tx: Tx): Promise<QuietHours | null> {
  const [hours] = await tx
    .select({
      starts: sql<string>`to_char(${quietHours.starts}, 'HH24:MI')`,
      ends: sql<string>`to_char(${quietHours.ends}, 'HH24:MI')`,
      timeZone: quietHours.timeZone,
    })
    .from(quietHours);
  return hours ?? null;
}

/** Until when someone from the user's clubs is quiet. Null when they aren't now, or it is none of the user's business. */
export async function readQuietUntil(tx: Tx, personId: string): Promise<string | null> {
  const { rows } = (await tx.execute(
    sql`select to_char(access.quiet_until(${personId}) at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') as until`,
  )) as { rows: { until: string | null }[] };
  return rows[0]!.until;
}
