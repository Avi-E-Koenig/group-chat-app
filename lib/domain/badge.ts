import { type Club, isOpen } from "./chat.ts";
import type { MeetupNews } from "./meetup.ts";
import { type Level, levelIn } from "./notify.ts";

/** What is unread in a channel, as the server counts it. */
type Counts = {
  /** In the channel itself. */
  count: number;
  /** In the channel and its threads together, as part of the other two. */
  mentions: number;
  /** In threads they are in. */
  replies?: number;
};

/** What a badge shows. `direct` is the part of the count that is in direct messages. Those are as loud as a mention. */
export type Tally = Counts & {
  direct?: number;
  /** About a meet-up they are going to. */
  news?: MeetupNews;
};
/** Bold says that something is unread. It stays in quiet hours, when the tally is empty. */
export type Badge = Tally & { isBold: boolean };

type Options = { level: Level; isDirect?: boolean; news?: MeetupNews; isQuiet: boolean };

/**
 * The one place that decides what someone sees of what is unread (ADR 0011). Undefined when there is nothing to show.
 * Mentions and changes to their meet-ups get through any level, and only a canceled one gets through quiet hours. In a
 * direct message everything is addressed to them, so a mention adds nothing, unless it is muted.
 */
export function badgeOf(
  { count, mentions, replies = 0 }: Counts = { count: 0, mentions: 0 },
  { level, isDirect = false, news, isQuiet }: Options,
): Badge | undefined {
  const isMuted = level === "muted";
  const isBold = !isMuted && count + replies > 0;
  const tally: Tally = isQuiet
    ? { count: 0, mentions: 0, news: news === "canceled" ? news : undefined }
    : isMuted
      ? { count: 0, mentions, news }
      : isDirect
        ? { count, mentions: 0, direct: count }
        : { count: level === "mentions" ? 0 : count, mentions, replies, news };
  return isBold || isLit(tally) ? { ...tally, isBold } : undefined;
}

/** Whether there is anything on the badge at all. */
export const isLit = ({ count, mentions, replies = 0, news }: Tally): boolean =>
  count + mentions + replies > 0 || news !== undefined;

/** For every conversation that has one. */
export function badgesOf(
  clubs: readonly Club[],
  unread: ReadonlyMap<string, Counts>,
  isQuiet: boolean,
): ReadonlyMap<string, Badge> {
  const badges = new Map<string, Badge>();
  const add = (id: string, options: Omit<Options, "isQuiet">) => {
    const badge = badgeOf(unread.get(id), { ...options, isQuiet });
    if (badge) badges.set(id, badge);
  };
  for (const club of clubs) {
    for (const channel of club.channels)
      if (isOpen(channel)) add(channel.id, { level: levelIn(club, channel), news: channel.meetup?.news });
    // A muted club has no say over these.
    for (const { id, level = "everything" } of club.directMessages) add(id, { level, isDirect: true });
  }
  return badges;
}

/** A club's badges together, leaving out the conversation on screen. */
export function sumBadges(
  { channels, directMessages }: Pick<Club, "channels" | "directMessages">,
  badges: ReadonlyMap<string, Badge>,
  exceptId?: string,
): Badge {
  const sum: Badge = { count: 0, mentions: 0, direct: 0, replies: 0, isBold: false };
  for (const { id } of [...channels, ...directMessages]) {
    const badge = id === exceptId ? undefined : badges.get(id);
    if (!badge) continue;
    sum.count += badge.count;
    sum.mentions += badge.mentions;
    sum.direct! += badge.direct ?? 0;
    sum.replies! += badge.replies ?? 0;
    sum.isBold ||= badge.isBold;
    if (badge.news && sum.news !== "canceled") sum.news = badge.news;
  }
  return sum;
}

/**
 * What the entry of Activity counts: messages they haven't read, and news of their meet-ups they haven't seen.
 * Levels don't matter here, because they were applied when it was written. Quiet hours do.
 */
export function newActivity(messages: number, clubs: readonly Club[], isQuiet: boolean): number {
  const news = clubs.flatMap(({ channels }) =>
    channels.flatMap((item) => (isOpen(item) && item.meetup?.newsRows) || []),
  );
  return news.reduce((sum, { all, canceled }) => sum + (isQuiet ? canceled : all), isQuiet ? 0 : messages);
}

type ThreadCounts = { channelId: string; count: number; mentions: number };

/** Which threads of a channel show that something is new in them. Of a muted one, only the replies that mention them. */
export function litThreads<Thread extends ThreadCounts>(
  threads: ReadonlyMap<string, Thread>,
  channelId: string,
  options: Pick<Options, "level" | "isQuiet">,
): ReadonlyMap<string, Thread> {
  const lit = [...threads].flatMap(([id, thread]): [string, Thread][] => {
    if (thread.channelId !== channelId) return [];
    const badge = badgeOf({ count: 0, mentions: thread.mentions, replies: thread.count }, options);
    if (!badge || !isLit(badge)) return [];
    return [[id, { ...thread, count: badge.replies ?? badge.mentions, mentions: badge.mentions }]];
  });
  return new Map(lit);
}

/** The same for all of its threads together. */
export function threadBadge(
  threads: ReadonlyMap<string, ThreadCounts>,
  channelId: string,
  options: Pick<Options, "level" | "isQuiet">,
): Badge | undefined {
  const sum = { count: 0, mentions: 0, replies: 0 };
  for (const thread of threads.values()) {
    if (thread.channelId !== channelId) continue;
    sum.mentions += thread.mentions;
    sum.replies += thread.count;
  }
  return badgeOf(sum, options);
}
