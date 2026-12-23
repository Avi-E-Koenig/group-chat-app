import type { Club } from "./chat.ts";

/** A channel's next meet-up, or its last one until someone plans another. */
export type Meetup = {
  id: string;
  title: string;
  place: string;
  /** Whatever the club measures: "8.2 km", "Ch. 1-12". */
  measure: string;
  /** What the clock says there when it starts, like "2026-11-05T19:00". */
  startsLocal: string;
  timeZone: string;
  /** The exact moment, ISO 8601. Members get it from the database and never work it out themselves. */
  startsAt: string;
  organizerId: string | null;
  goingIds: string[];
  /** Only when it's canceled. */
  canceledReason: string | null;
  rev: number;
  /** When the latest change was that the viewer was told of and hasn't seen, to this one or an earlier one here. */
  newsAt?: string;
  /** What that news is. A cancellation among it counts for more than any other change. */
  news?: MeetupNews;
  /** In how many rows of Activity that is, and how many of them are cancellations. */
  newsRows?: { all: number; canceled: number };
};
export type MeetupNews = "changed" | "canceled";
/** What says when it is, and whether it still is. */
export type MeetupTime = Pick<Meetup, "startsLocal" | "timeZone" | "startsAt" | "canceledReason">;

/** What someone fills in. */
export type MeetupDetails = Pick<Meetup, "title" | "place" | "measure" | "startsLocal" | "timeZone">;

export const MAX_TITLE = 80;
export const MAX_PLACE = 80;
export const MAX_MEASURE = 20;
export const MAX_REASON = 200;

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

/** Why a meet-up can't be planned or changed. The database decides. */
export const MEETUP_REFUSALS = {
  "already-planned": "Someone has planned one in the meantime. A channel has one meet-up at a time.",
  "already-started": "It has started, so it can’t be changed any more.",
  canceled: "It has been canceled in the meantime.",
  "in-the-past": "That time has passed. Choose a later one.",
  "too-far-ahead": "That’s more than a year ahead. Choose an earlier date.",
  "no-such-time": "The clocks go forward that night, so that time doesn’t exist. Choose another one.",
  "unknown-zone": "We don’t know that time zone. Choose another one for the same place.",
};
export type MeetupRefusal = keyof typeof MEETUP_REFUSALS;
export type MeetupEntry = { channelId: string } | { refusal: MeetupRefusal };

/** With this person going or not. The same object if nothing changes. New ones come last, as in the database. */
export function withAnswer(meetup: Meetup, personId: string, on: boolean): Meetup {
  if (meetup.goingIds.includes(personId) === on) return meetup;
  const others = meetup.goingIds.filter((id) => id !== personId);
  return { ...meetup, goingIds: on ? [...others, personId] : others };
}

/** What to call the measure, and what one looks like. */
export function measureOf(crest: string): { label: string; example: string } {
  const MEASURES: Record<string, [string, string]> = {
    run: ["Distance", "8.2 km"],
    bike: ["Distance", "45 km"],
    climb: ["Height", "640 m"],
    game: ["Players", "5-stack"],
    dice: ["Players", "3 to 5"],
    book: ["Chapters", "Ch. 1-12"],
    film: ["Running time", "147 min"],
    music: ["How long", "2 sets"],
    food: ["How many", "6 courses"],
  };
  const [label, example] = MEASURES[crest] ?? ["How long", "2 hrs"];
  return { label, example };
}

/** Null for anything the form wouldn't send. */
export function parseMeetup(input: Record<string, unknown>): MeetupDetails | null {
  const text = (name: string, most: number) => {
    const value = typeof input[name] === "string" ? input[name].trim() : "";
    return value.length <= most ? value : "";
  };
  const [title, place, measure] = [text("title", MAX_TITLE), text("place", MAX_PLACE), text("measure", MAX_MEASURE)];
  const { startsLocal, timeZone } = input;
  if (!title || !place || !measure || typeof startsLocal !== "string" || typeof timeZone !== "string") return null;
  if (!isWallTime(startsLocal) || !isZone(timeZone)) return null;
  return { title, place, measure, startsLocal, timeZone };
}

export function parseReason(input: unknown): string | null {
  const reason = typeof input === "string" ? input.trim() : "";
  return reason.length > 0 && reason.length <= MAX_REASON ? reason : null;
}

/** The wall time as if it were UTC, for doing sums with it. */
const asUtc = (local: string) => Date.parse(`${local}:00Z`);
const fromUtc = (ms: number) => new Date(ms).toISOString().slice(0, 16);

/** Also refuses the 30th of February, which would become a day in March. */
function isWallTime(text: string): boolean {
  if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(text)) return false;
  const ms = asUtc(text);
  return !Number.isNaN(ms) && fromUtc(ms) === text;
}

/** Only names like Europe/London. Postgres and browsers read short ones like CET differently. */
export function isZone(zone: string): boolean {
  if (zone !== "UTC" && !zone.includes("/")) return false;
  try {
    return Boolean(formatterFor(zone));
  } catch {
    return false;
  }
}

const formatters = new Map<string, Intl.DateTimeFormat>();
function formatterFor(timeZone: string): Intl.DateTimeFormat {
  let formatter = formatters.get(timeZone);
  if (!formatter) {
    const two = "2-digit";
    formatter = new Intl.DateTimeFormat("en-US", {
      ...{ timeZone, hourCycle: "h23", year: "numeric", month: two, day: two, hour: two, minute: two },
    });
    formatters.set(timeZone, formatter);
  }
  return formatter;
}

/** What the clock says in a zone at a moment. */
export function wallTime(at: number, zone: string): string {
  const parts = Object.fromEntries(
    formatterFor(zone)
      .formatToParts(at)
      .map(({ type, value }) => [type, value]),
  );
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}`;
}

/**
 * The moment a clock in a zone says this, for guests, who have no database. The same rules as Postgres: a time that
 * happens twice means the second one. Null for a time that the clocks skip, which the database refuses too.
 */
export function momentOf(local: string, zone: string): number | null {
  const { found } = momentsOf(local, zone);
  return found.length > 0 ? Math.max(...found) : null;
}

/** Every moment a clock says this. `moved` is where a time that the clocks skip ends up when it goes forward with them. */
export function momentsOf(local: string, zone: string): { found: number[]; moved: number } {
  const wanted = asUtc(local);
  const offsetAt = (at: number) => asUtc(wallTime(at, zone)) - at;
  // Whatever the clocks do that day, one of these two is in force.
  const candidates = [wanted - offsetAt(wanted - DAY), wanted - offsetAt(wanted + DAY)];
  return { found: candidates.filter((at) => wallTime(at, zone) === local), moved: candidates[0]! };
}

/** The database's checks, for guests. */
export function refuseStart({ startsLocal, timeZone }: MeetupDetails, now: number): MeetupRefusal | null {
  const at = momentOf(startsLocal, timeZone);
  if (at === null) return "no-such-time";
  if (at <= now) return "in-the-past";
  return at > now + 365 * DAY ? "too-far-ahead" : null;
}

type Managed = Pick<Meetup, "organizerId">;
/** The organizer, the owner and admins, or anyone when the organizer has left the channel. The database has the last word. */
export const mayManage = (
  { role }: Pick<Club, "role">,
  { memberIds }: { memberIds: string[] },
  { organizerId }: Managed,
  viewerId: string,
) => organizerId === viewerId || role !== "member" || organizerId === null || !memberIds.includes(organizerId);

export type MeetupLook = {
  state: "ahead" | "today" | "went" | "canceled";
  /** "Thu", "Tomorrow", "Tonight" or "Today". */
  day: string;
  /** "5 Nov" */
  date: string;
  /** "19:00", as the clock says there. */
  time: string;
  /** When their own clock says something else: "20:00", or "Fri 01:00" on another day. */
  ownTime: string | null;
  /** "in 45 min", on the day. */
  countdown: string | null;
  /** When any of this may be different. Null when it never will. */
  lookAgainAt: number | null;
};

const dayFormat = new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", weekday: "short" });
const dateFormat = new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", day: "numeric", month: "short" });
const dayOf = (local: string) => dayFormat.format(asUtc(local));

/** How a meet-up reads at a moment. The days go by its own zone, so that everyone reads the same. */
export function lookAt(meetup: MeetupTime, now: number, viewerZone: string): MeetupLook {
  const startsAt = Date.parse(meetup.startsAt);
  const local = meetup.startsLocal;
  // This browser may be older than the zone's name.
  const zone = isZone(meetup.timeZone) ? meetup.timeZone : viewerZone;
  const left = startsAt - now;
  const own = wallTime(startsAt, viewerZone);
  const time = local.slice(11);
  const look = {
    day: dayOf(local),
    date: dateFormat.format(asUtc(local)),
    time,
    ownTime:
      own === local ? null : own.slice(0, 10) === local.slice(0, 10) ? own.slice(11) : `${dayOf(own)} ${own.slice(11)}`,
    countdown: null,
  };
  if (meetup.canceledReason !== null) return { ...look, state: "canceled", lookAgainAt: null };
  if (left <= 0) return { ...look, state: "went", lookAgainAt: null };

  const here = wallTime(now, zone);
  const daysAhead = (asUtc(`${local.slice(0, 10)}T00:00`) - asUtc(`${here.slice(0, 10)}T00:00`)) / DAY;
  // Every midnight and every 17:00 anywhere is on one of these.
  const nextQuarter = (Math.floor(now / (HOUR / 4)) + 1) * (HOUR / 4);
  if (daysAhead > 0 && left > 2 * HOUR) {
    return {
      ...look,
      state: "ahead",
      day: daysAhead === 1 ? "Tomorrow" : look.day,
      lookAgainAt: Math.min(nextQuarter, startsAt - 2 * HOUR),
    };
  }
  const minutes = Math.ceil(left / 60_000);
  return {
    ...look,
    state: "today",
    day: Number(here.slice(11, 13)) >= 17 ? "Tonight" : "Today",
    countdown: minutes < 120 ? `in ${minutes} min` : `in ${Math.round(minutes / 60)} hrs`,
    lookAgainAt: Math.min(nextQuarter, startsAt - (minutes - 1) * 60_000),
  };
}

/** The club's first one that is still to come, in the channels they are in. */
export function nextMeetup({ channels }: Pick<Club, "channels">, now: number): Meetup | undefined {
  return channels
    .flatMap((channel) => ("meetup" in channel && channel.meetup ? [channel.meetup] : []))
    .filter(({ canceledReason, startsAt }) => canceledReason === null && Date.parse(startsAt) > now)
    .toSorted((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt))[0];
}
