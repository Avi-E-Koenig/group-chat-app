import { usePathname } from "next/navigation";
import type { MouseEvent } from "react";
import { type Club, isOpen, type OpenChannel } from "@/lib/domain/chat";

/** Where a club starts: `/app/new`. No club has this id. */
export const NEW = "new";
/** And their own name and avatar: `/app/settings`. */
export const SETTINGS = "settings";

export type Place = {
  club: Club;
  /** Undefined when they aren't in any of the club's channels. */
  channel: OpenChannel | undefined;
  /** On a phone, the channel list and the conversation take turns. */
  isListOnPhone: boolean;
};

export type Start = { clubId?: string; channelId?: string };

/**
 * `/app` is where someone starts, `/app/<club>` a club (on phones, its channel list) and `/app/<club>/<channel>` a
 * conversation. Null for an address they can't open, whether it is someone else's or was never there.
 */
export function findPlace(clubs: Club[], segments: string[], start: Start = {}): Place | null {
  const [clubId, channelId, ...rest] = segments;
  const club = clubId === undefined ? (clubs.find(({ id }) => id === start.clubId) ?? clubs[0]) : byId(clubs, clubId);
  if (!club || rest.length > 0) return null;

  const open = club.channels.filter(isOpen);
  if (channelId !== undefined) {
    const channel = byId(open, channelId);
    return channel ? { club, channel, isListOnPhone: false } : null;
  }
  const channel = open.find(({ id }) => id === start.channelId) ?? open[0];
  return { club, channel, isListOnPhone: clubId !== undefined || !channel };
}

const byId = <Item extends { id: string }>(items: Item[], id: string) => items.find((item) => item.id === id);

/** The parts of the address after `base`. */
export function useSegments(base: string): string[] {
  return usePathname().slice(base.length).split("/").filter(Boolean).map(decode);
}

function decode(segment: string) {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

/** Everything is already loaded, so moving only changes the address. Modified clicks still open a new tab. */
export const linkTo = (href: string) => ({
  href,
  onClick(event: MouseEvent) {
    if (event.metaKey || event.ctrlKey || event.shiftKey) return;
    event.preventDefault();
    window.history.pushState(null, "", href);
  },
});
