import type { Club, Home } from "./chat.ts";
import { isZone, momentsOf, wallTime } from "./meetup.ts";

/** What of a channel may interrupt someone (ADR 0011). */
export type Level = "everything" | "mentions" | "muted";

/** Every day from one time to the other, by the clock in that zone. It crosses midnight when it ends before it starts. */
export type QuietHours = {
  /** Like "22:00". */
  starts: string;
  ends: string;
  timeZone: string;
};

export const parseLevel = (input: unknown): Level | null =>
  input === "everything" || input === "mentions" || input === "muted" ? input : null;

/** Null for anything the form wouldn't send. */
export function parseQuietHours(input: unknown): QuietHours | null {
  if (typeof input !== "object" || input === null) return null;
  const { starts, ends, timeZone } = input as Record<string, unknown>;
  if (!isTime(starts) || !isTime(ends) || starts === ends) return null;
  return typeof timeZone === "string" && isZone(timeZone) ? { starts, ends, timeZone } : null;
}
const isTime = (value: unknown): value is string =>
  typeof value === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(value);

/** One that the clocks skip moves forward with them, and of one that happens twice it is the first. As in the database. */
function firstMoment(local: string, zone: string): number {
  const { found, moved } = momentsOf(local, zone);
  return found.length > 0 ? Math.min(...found) : moved;
}

const DAY = 24 * 60 * 60 * 1000;

/** Whether it is quiet at a moment, and until when that stays so. */
export function lookAtQuiet({ starts, ends, timeZone }: QuietHours, now: number): { isQuiet: boolean; until: number } {
  // This browser may be older than the zone's name.
  const zone = isZone(timeZone) ? timeZone : Intl.DateTimeFormat().resolvedOptions().timeZone;
  const today = Date.parse(`${wallTime(now, zone).slice(0, 10)}T00:00Z`);
  const momentOn = (day: number, time: string) =>
    firstMoment(`${new Date(today + day * DAY).toISOString().slice(0, 10)}T${time}`, zone);
  // One more than looks necessary: a clock change can leave nothing of a short one.
  const nights = [-1, 0, 1, 2].map((day) => ({
    from: momentOn(day, starts),
    to: momentOn(ends <= starts ? day + 1 : day, ends),
  }));
  const running = nights.filter(({ from, to }) => from <= now && now < to);
  if (running.length > 0) return { isQuiet: true, until: Math.max(...running.map(({ to }) => to)) };
  return {
    isQuiet: false,
    until: Math.min(...nights.filter(({ from, to }) => now < from && from < to).map(({ from }) => from)),
  };
}

/** What counts for a channel: a muted club beats its own level. */
export const levelIn = ({ isMuted }: Pick<Club, "isMuted">, { level = "everything" }: { level?: Level }): Level =>
  isMuted ? "muted" : level;

/** What is the default is left out, as in the server's answer. */
export function withLevel(home: Home, conversationId: string, level: Level): Home {
  const set = <Item extends { id: string }>(item: Item): Item =>
    item.id === conversationId ? { ...item, level: level === "everything" ? undefined : level } : item;
  const clubs = home.clubs.map((club) => ({
    ...club,
    channels: club.channels.map(set),
    directMessages: club.directMessages.map(set),
  }));
  return { ...home, clubs };
}

export const withMute = (home: Home, clubId: string, on: boolean): Home => ({
  ...home,
  clubs: home.clubs.map((club) => (club.id === clubId ? { ...club, isMuted: on || undefined } : club)),
});

export const withQuietHours = (home: Home, hours: QuietHours | null): Home => ({
  ...home,
  quietHours: hours ?? undefined,
});
