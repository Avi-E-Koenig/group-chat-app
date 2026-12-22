export type Person = { id: string; name: string; avatarSeed: string };

export type OpenChannel = { id: string; isPrivate: boolean; name: string; topic: string };
/** A private channel the viewer isn't in. The server sends nothing else about it. */
export type HiddenChannel = { id: string; isPrivate: true; name?: undefined };

export type Club = {
  id: string;
  name: string;
  crest: string;
  colorPair: string;
  /** People only: the guest and agents don't count. */
  memberIds: string[];
  channels: (OpenChannel | HiddenChannel)[];
};

/** A message as it is stored. */
export type Row = {
  id: string;
  seq: number;
  authorId: string;
  body: string;
  /** ISO 8601. */
  createdAt: string;
  /** Matches a message to the copy its sender shows while it is on its way. */
  clientMsgId?: string;
};

export const MAX_BODY = 4000;
/** How many messages load at a time. */
export const PAGE_SIZE = 50;

export const isOpen = (channel: Club["channels"][number]): channel is OpenChannel => channel.name !== undefined;
