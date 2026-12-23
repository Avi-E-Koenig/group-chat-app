import { usePathname, useSearchParams } from "next/navigation";
import type { MouseEvent } from "react";
import { type Club, type DirectMessage, isOpen, type OpenChannel } from "@/lib/domain/chat";
import type { SearchHit } from "@/lib/domain/search";
import { sortChannels } from "./list-order";

/** Where a club starts: `/app/new`. No club has this id. */
export const NEW = "new";
/** And what is theirs in all of them: `/app/settings`. */
export const SETTINGS = "settings";
/** What was about them, in any club: `/app/activity`. */
export const ACTIVITY = "activity";

export type Place = {
  club: Club;
  /** Undefined when they aren't in any of the club's channels. */
  channel: OpenChannel | undefined;
  /** The message whose replies are open next to the channel. Whether there is such a thread, only loading it tells. */
  threadId?: string;
  /** Instead of a channel. Without an id it has yet to be started. */
  direct?: DirectMessage | { id?: undefined; personId: string };
  /** On a phone, the channel list and the conversation take turns. */
  isListOnPhone: boolean;
};

export type Start = { clubId?: string; channelId?: string };

type Options = {
  viewerId?: string;
  /** What `/app` itself opens. */
  start?: Start;
  /** The conversation they last had open in each club. */
  last?: Record<string, string>;
};

/**
 * `/app` is where someone starts, `/app/<club>` a club (on phones, its channel list) and `/app/<club>/<channel>` a
 * conversation. `/app/<club>/<channel>/<message>` has that message's thread open too. A club opens where they last were in it, or else in its main channel. `/app/<club>/@<person>` is the
 * conversation with that person, which may not have started. Null for an address they can't open, whether it is someone
 * else's or was never there.
 */
export function findPlace(
  clubs: Club[],
  segments: string[],
  { viewerId = "", start = {}, last = {} }: Options = {},
): Place | null {
  const [clubId, channelId, threadId, ...rest] = segments;
  const club = clubId === undefined ? (clubs.find(({ id }) => id === start.clubId) ?? clubs[0]) : byId(clubs, clubId);
  if (!club || rest.length > 0) return null;

  const open = sortChannels(club.channels.filter(isOpen));
  if (channelId !== undefined) {
    const channel = byId(open, channelId);
    if (channel) return { club, channel, threadId, isListOnPhone: false };
    // Direct messages have no threads.
    const direct = threadId === undefined ? findDirect(club, channelId, viewerId) : undefined;
    return direct ? { club, channel, direct, isListOnPhone: false } : null;
  }
  const lastId = (clubId !== undefined && last[clubId]) || "";
  const direct = byId(club.directMessages, lastId);
  const channel = direct ? undefined : (byId(open, lastId) ?? open.find(({ id }) => id === start.channelId) ?? open[0]);
  return { club, channel, direct, isListOnPhone: clubId !== undefined || !(channel ?? direct) };
}

function findDirect(club: Club, segment: string, viewerId: string): Place["direct"] {
  if (!segment.startsWith("@")) return byId(club.directMessages, segment);
  const personId = segment.slice(1);
  const existing = club.directMessages.find((direct) => direct.personId === personId);
  return existing ?? (personId !== viewerId && club.memberIds.includes(personId) ? { personId } : undefined);
}

const byId = <Item extends { id: string }>(items: Item[], id: string) => items.find((item) => item.id === id);

/** The parts of the address after `base`. */
export function useSegments(base: string): string[] {
  return usePathname().slice(base.length).split("/").filter(Boolean).map(decode);
}

/** `?message=<id>` after a conversation or a thread opens that message in it. */
export const useMessageId = (): string | undefined => useSearchParams().get("message") || undefined;

/** Where a found message is, below the app's address. A reply is in its thread. */
export function pathOf(clubId: string, { channelId, row: { id, parentId } }: SearchHit): string {
  const place = [clubId, channelId, ...(parentId ? [parentId] : [])].map(encodeURIComponent).join("/");
  return `${place}?message=${encodeURIComponent(id)}`;
}

function decode(segment: string) {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

/** Everything is already loaded, so moving only changes the address. Modified clicks still open a new tab. */
export const linkTo = (href: string, go = () => window.history.pushState(null, "", href)) => ({
  href,
  onClick(event: MouseEvent) {
    if (event.metaKey || event.ctrlKey || event.shiftKey) return;
    event.preventDefault();
    go();
  },
});
