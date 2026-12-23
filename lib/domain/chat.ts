import type { LinkPreview } from "./links.ts";
import type { Meetup } from "./meetup.ts";
import type { Level, QuietHours } from "./notify.ts";
import type { SentPhoto } from "./photo.ts";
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
  /** The viewer's own, left out while it is "everything". */
  level?: Level;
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
  /** As for a channel, but never "mentions". */
  level?: Level;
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
  /** The viewer has muted all of its channels. Left out when they haven't. */
  isMuted?: true;
};

/** Everything about their clubs except what is said in them. `people` are those from all the clubs together. */
export type Home = {
  clubs: Club[];
  people: Person[];
  /** The viewer's own. Of anyone else's, only `quietUntil` tells anything. */
  quietHours?: QuietHours;
};

/** A message as it is stored. */
export type Row = {
  id: string;
  seq: number;
  authorId: string;
  /** Empty once deleted, and it can be with photos. */
  body: string;
  /** ISO 8601. */
  createdAt: string;
  edited: boolean;
  deleted: boolean;
  /** Private channels it mentions that the viewer isn't in. */
  hiddenChannels?: string[];
  /** In the order they first came. Left out when there are none. */
  reactions?: Reaction[];
  /** In their order, up to four. Left out when there are none, and then there is text. */
  photos?: SentPhoto[];
  /** The card of its first link. */
  preview?: LinkPreview;
  /** Goes up with every change, so the newest copy of a message is known. */
  rev: number;
  /** Matches a message to the copy its sender shows while it is on its way. */
  clientMsgId?: string;
  /** What it is a reply to. In a channel's pages, replies are stubs. */
  parentId?: string;
};

/**
 * What the channel needs to know of a reply: that its seq isn't missing, and what its parent says about the thread. The
 * text stays in the thread.
 */
export const stubOf = ({ id, seq, authorId, createdAt, deleted, rev, parentId, clientMsgId }: Row): Row => ({
  ...{ id, seq, authorId, createdAt, deleted, rev, parentId, ...(clientMsgId && { clientMsgId }) },
  body: "",
  edited: false,
});

export const MAX_BODY = 4000;
/** How many of the channel's messages load at a time. The replies in between come on top, up to `MAX_PAGE` rows. */
export const PAGE_SIZE = 50;
/** Up to this many new messages load at once when a channel opens, so it can start at the first of them. */
export const MAX_NEW_LOADED = 200;
/** What was already read, shown above the first new message. */
export const NEW_CONTEXT = 10;
/** Counting stops here. */
export const COUNT_LIMIT = 100;

export const countLabel = (count: number): string => (count >= COUNT_LIMIT ? `${COUNT_LIMIT - 1}+` : String(count));

type Position = {
  latestSeq: number;
  readSeq: number;
  count: number;
  /** How many of those mention them. */
  mentions: number;
};
/** Where someone stands in a channel. Their own messages, deleted ones and replies don't count. */
export type Unread = Position & {
  channelId: string;
  /** Threads they are in with something unread, the newest first. Left out when there are none. */
  threads?: ThreadUnread[];
};
/** The same for a thread. `id` is the message it hangs from, and `latestSeq` the newest reply that counts. */
export type ThreadUnread = Position & {
  id: string;
  /** How many of them are in Activity. Not those that came while the channel was muted, unless they mention them. */
  activity: number;
};

/** The most rows one request returns. */
export const MAX_PAGE = 500;

/**
 * The seq a page starts at when it ends at `end`. `starts` are the seqs it should reach back to. A busy thread can put
 * so many replies in between that there is no room for that.
 */
export const pageStart = (end: number, ...starts: number[]): number =>
  Math.max(1, end - MAX_PAGE + 1, Math.min(...starts));

export const isOpen = <Channel extends { name?: string }>(
  channel: Channel,
): channel is Exclude<Channel, HiddenChannel> => channel.name !== undefined;

/** `unread` comes with the first page only, from the same moment as the rows. */
export type Page = { rows: Row[]; latestSeq: number; unread?: Pick<Unread, "readSeq" | "count"> };

/** A thread, all from the same moment. */
export type ThreadPage = {
  parent: Row;
  /** With their text, oldest first. The newest `MAX_PAGE` of them. */
  replies: Row[];
  hasEarlier: boolean;
  /** The channel's newest seq, so a reply that is heard of later can be told from one left out here. */
  latestSeq: number;
  /** How far the viewer has read in it. Null when they aren't in this thread. */
  readSeq: number | null;
};
