import type { Meetup } from "./meetup.ts";
import type { Reaction } from "./reactions.ts";

export type Person = { id: string; name: string; avatarSeed: string };

export type OpenChannel = {
  id: string;
  isPrivate: boolean;
  name: string;
  topic: string;
  /** The one the club started with, which stays. */
  isMain: boolean;
  createdBy: string | null;
  /** People only, as in the club. */
  memberIds: string[];
  /** The next one, or the last one until someone plans another. */
  meetup?: Meetup;
};
/** What the club's list says about a public channel they haven't joined. */
export type ListedChannel = Pick<OpenChannel, "id" | "name" | "isPrivate" | "topic"> & { members: number };
/** A private channel the viewer isn't in. The server sends nothing else about it. */
export type HiddenChannel = { id: string; isPrivate: true; name?: undefined };

/** Between the viewer and one other person, in one club. */
export type DirectMessage = {
  id: string;
  /** Null once that person has left the club. Then it can only be read, even if they come back. */
  personId: string | null;
};

/** What the owner can make someone. */
export type GivenRole = Exclude<Role, "owner">;
export type Role = "owner" | "admin" | "member";

export type Club = {
  id: string;
  name: string;
  description: string;
  crest: string;
  colorPair: string;
  /** The viewer's own. */
  role: Role;
  /** Part of the link that lets people in. Guests have none. */
  inviteCode?: string;
  /** People only: the guest and agents don't count. */
  memberIds: string[];
  ownerId: string | null;
  adminIds: string[];
  channels: (OpenChannel | HiddenChannel)[];
  /** Public channels they haven't joined: a message can mention those too. */
  unjoined: ListedChannel[];
  /** Newest activity first, as of when the club was loaded. */
  directMessages: DirectMessage[];
};

/** Everything about their clubs except what is said in them. `people` are those from all the clubs together. */
export type Home = { clubs: Club[]; people: Person[] };

/** A message as it is stored. */
export type Row = {
  id: string;
  seq: number;
  authorId: string;
  /** Empty once deleted. */
  body: string;
  /** ISO 8601. */
  createdAt: string;
  edited: boolean;
  deleted: boolean;
  /** Private channels it mentions that the viewer isn't in. */
  hiddenChannels?: string[];
  /** In the order they first came. Left out when there are none. */
  reactions?: Reaction[];
  /** Goes up with every change, so the newest copy of a message is known. */
  rev: number;
  /** Matches a message to the copy its sender shows while it is on its way. */
  clientMsgId?: string;
};

export const MAX_BODY = 4000;
/** How many messages load at a time. */
export const PAGE_SIZE = 50;
/** Up to this many new messages load at once when a channel opens, so it can start at the first of them. */
export const MAX_NEW_LOADED = 200;
/** What was already read, shown above the first new message. */
export const NEW_CONTEXT = 10;
/** Counting stops here. */
export const COUNT_LIMIT = 100;

export const countLabel = (count: number): string => (count >= COUNT_LIMIT ? `${COUNT_LIMIT - 1}+` : String(count));

/** Where someone stands in a channel. Their own messages and deleted ones don't count. */
export type Unread = {
  channelId: string;
  latestSeq: number;
  readSeq: number;
  count: number;
  /** How many of those mention them. */
  mentions: number;
};

/** The seq the first page starts at: the newest page, or further back if that shows where the new messages begin. */
export function firstPageStart({ latestSeq, readSeq, count }: Pick<Unread, "latestSeq" | "readSeq" | "count">): number {
  const newest = latestSeq - PAGE_SIZE + 1;
  const reachable = count > 0 && latestSeq - readSeq <= MAX_NEW_LOADED;
  return Math.max(1, reachable ? Math.min(newest, readSeq + 1 - NEW_CONTEXT) : newest);
}

/** The most messages one request returns. */
export const MAX_PAGE = 500;

export const isOpen = <Channel extends { name?: string }>(
  channel: Channel,
): channel is Exclude<Channel, HiddenChannel> => channel.name !== undefined;

/** `unread` comes with the first page only, from the same moment as the rows. */
export type Page = { rows: Row[]; latestSeq: number; unread?: Pick<Unread, "readSeq" | "count"> };
