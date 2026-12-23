import "server-only";
import clubsFile from "../../../data/sample-clubs.json" with { type: "json" };
import scriptFile from "../../../data/guest-script.json" with { type: "json" };
import { wallTime } from "../../domain/meetup.ts";
import { type Club, type HiddenChannel, isOpen, type OpenChannel, type Person, type Row } from "../../domain/chat.ts";
import type { SentPhoto } from "../../domain/photo.ts";
import type { LinkPreview } from "../../domain/links.ts";
import type { PresenceState } from "../presence.ts";

export type ScriptEvent =
  | { at: number; type: "presence"; userId: string; presence: PresenceState | "offline" }
  | { at: number; type: "typing"; channelId: string; userId: string; seconds: number; parentId?: string }
  | { at: number; type: "reaction"; messageId: string; emoji: string; userId: string }
  | { at: number; type: "rsvp"; meetupId: string; userId: string; going: boolean }
  | {
      at: number;
      type: "message";
      message: {
        id: string;
        channelId: string;
        authorId: string;
        body: string;
        parentId?: string;
        photos?: SentPhoto[];
      };
    };

export type GuestData = {
  /** When all of this "happened". The browser shifts every time by the distance to the real now. */
  now: string;
  viewerId: string;
  startClubId: string;
  startChannelId: string;
  people: Person[];
  present: Record<string, PresenceState>;
  clubs: Club[];
  messages: Record<string, Row[]>;
  /** How far the guest has read in each channel, as a seq. */
  read: Record<string, number>;
  script: ScriptEvent[];
};

/**
 * Everything a guest may see. Built field by field, so something new in the sample data stays private until
 * someone adds it here. Agents aren't part of the app.
 */
export function guestData(): GuestData {
  const guest = clubsFile.guest;
  const agents = new Set(clubsFile.users.filter((user) => "isAgent" in user && user.isAgent).map(({ id }) => id));
  const people = [...clubsFile.users.filter(({ id }) => !agents.has(id)), guest];
  const mentionsAgent = (body: string) => [...agents].some((id) => body.includes(`<@${id}>`));

  const reactionsOf = (message: object): Pick<Row, "reactions"> => {
    const given = "reactions" in message ? (message.reactions as { emoji: string; userIds: string[] }[]) : [];
    const reactions = given
      .map(({ emoji, userIds }) => ({ emoji, by: userIds.filter((id) => !agents.has(id)) }))
      .filter(({ by }) => by.length > 0);
    return reactions.length > 0 ? { reactions } : {};
  };

  const previewOf = (message: object): Pick<Row, "preview"> => {
    if (!("id" in message && "linkPreview" in message) || !message.linkPreview) return {};
    const { title, description, siteName, image } = message.linkPreview as LinkPreview;
    // Not where its image is from: that site would hear of every guest. Ours has a copy, named after the message.
    const size = image && { width: image.width, height: image.height };
    return { preview: { id: message.id as string, title, description, siteName, image: size } };
  };

  /** Only asked for a channel the guest is in. */
  const meetupOf = (channelId: string): Pick<OpenChannel, "meetup"> => {
    const found = clubsFile.meetups.find((meetup) => meetup.channelId === channelId);
    if (!found) return {};
    const { id, title, place, measure, startsAt, timeZone, organizerId, goingIds, canceledReason } = found;
    const startsLocal = wallTime(Date.parse(startsAt), timeZone);
    return {
      meetup: {
        ...{ id, title, place, measure, startsAt, startsLocal, timeZone, organizerId, canceledReason, rev: 0 },
        goingIds: goingIds.filter((id) => !agents.has(id)),
      },
    };
  };

  const readable = new Set<string>();
  const clubs = clubsFile.clubs.map((club): Club => ({
    id: club.id,
    name: club.name,
    description: club.description,
    crest: club.crest,
    colorPair: club.colors.pair,
    role: "member",
    memberIds: club.members.filter(({ role }) => role !== "guest" && role !== "agent").map(({ userId }) => userId),
    ownerId: club.ownerId,
    adminIds: club.members.filter(({ role }) => role === "admin").map(({ userId }) => userId),
    channels: club.channels.map((channel): OpenChannel | HiddenChannel => {
      if (!channel.memberIds.includes(guest.id)) return { id: channel.id, isPrivate: true };
      readable.add(channel.id);
      return {
        id: channel.id,
        isPrivate: channel.isPrivate,
        name: channel.name,
        topic: channel.topic,
        isMain: channel === club.channels[0],
        createdBy: null,
        memberIds: channel.memberIds.filter((id) => id !== guest.id && !agents.has(id)),
        ...meetupOf(channel.id),
      };
    }),
    unjoined: [],
    directMessages: clubsFile.directMessages.flatMap(({ id, clubId, participantIds }) => {
      const personId = participantIds.find((person) => person !== guest.id);
      if (clubId !== club.id || !participantIds.includes(guest.id) || !personId || agents.has(personId)) return [];
      readable.add(id);
      return [{ id, personId }];
    }),
  }));

  const messages: Record<string, Row[]> = Object.fromEntries([...readable].map((id) => [id, []]));
  for (const message of clubsFile.messages.toSorted((a, b) => a.createdAt.localeCompare(b.createdAt))) {
    const channel = messages[placeOf(message)];
    if (!channel || agents.has(message.authorId) || mentionsAgent(message.body)) continue;
    const { id, authorId, body, createdAt } = message;
    const parentId = "parentId" in message ? message.parentId : null;
    // Its first message may have been about an agent, and left out.
    if (parentId && !channel.some((row) => row.id === parentId)) continue;
    channel.push({
      id,
      seq: channel.length + 1,
      authorId,
      body,
      createdAt,
      edited: "editedAt" in message && Boolean(message.editedAt),
      deleted: false,
      rev: 0,
      ...(parentId && { parentId }),
      ...reactionsOf(message),
      ...photosOf(message),
      ...previewOf(message),
    });
  }

  const read: Record<string, number> = {};
  for (const state of clubsFile.readState) {
    const rows = messages[placeOf(state)];
    if (!rows || state.userId !== guest.id) continue;
    read[placeOf(state)] = rows.filter(({ createdAt }) => createdAt <= state.lastReadAt).length;
  }

  const loaded = new Set(Object.values(messages).flatMap((rows) => rows.map(({ id }) => id)));
  for (const { channels } of clubs)
    for (const channel of channels) if (isOpen(channel) && channel.meetup) loaded.add(channel.meetup.id);
  const events = (scriptFile.events as ScriptEvent[]).filter((event) => {
    if (event.type === "message") return !agents.has(event.message.authorId) && !mentionsAgent(event.message.body);
    return !("userId" in event && agents.has(event.userId));
  });
  // People react to what the script itself brings, too.
  for (const event of events)
    if (event.type === "message" && readable.has(event.message.channelId)) loaded.add(event.message.id);

  return {
    now: clubsFile.now,
    viewerId: guest.id,
    startClubId: scriptFile.startClubId,
    startChannelId: scriptFile.startChannelId,
    people: people.map(({ id, displayName, avatarSeed }) => ({ id, name: displayName, avatarSeed: avatarSeed ?? id })),
    present: Object.fromEntries(
      people.flatMap(({ id, presence }) => (presence === "online" || presence === "away" ? [[id, presence]] : [])),
    ),
    clubs,
    messages,
    read,
    script: events.flatMap((event) => pickEvent(event, readable, loaded)),
  };
}

type Attachment = { url: string; width: number; height: number; alt: string };

/** Named after the last part of their address at Unsplash, like their copies in `public/photos`. */
function photosOf(message: object): { photos?: SentPhoto[] } {
  if (!("attachments" in message)) return {};
  const photos = (message.attachments as Attachment[]).map(({ url, width, height, alt }): SentPhoto => ({
    ...{ id: new URL(url).pathname.slice(1), type: "image/jpeg", width, height, description: alt },
  }));
  return { photos };
}

/** The sample data has one field for channels and one for direct messages. */
const placeOf = (item: { channelId?: string | null; conversationId?: string | null }): string =>
  item.channelId ?? item.conversationId ?? "";

/** The script is private data too, until it's checked against the channels the guest is in. */
export function pickEvent(
  event: ScriptEvent,
  readable: ReadonlySet<string>,
  /** The messages and meet-ups the guest can see, from the start or later. */
  loaded: ReadonlySet<string>,
): ScriptEvent[] {
  const { at, type } = event;
  if (type === "presence") return [{ at, type, userId: event.userId, presence: event.presence }];
  if (type === "typing") {
    const { channelId, userId, seconds, parentId } = event;
    if (!readable.has(channelId) || (parentId && !loaded.has(parentId))) return [];
    return [{ at, type, channelId, userId, seconds, ...(parentId && { parentId }) }];
  }
  if (type === "reaction") {
    const { messageId, emoji, userId } = event;
    return loaded.has(messageId) ? [{ at, type, messageId, emoji, userId }] : [];
  }
  if (type === "rsvp") {
    const { meetupId, userId, going } = event;
    return loaded.has(meetupId) ? [{ at, type, meetupId, userId, going }] : [];
  }
  if (type === "message") {
    const { id, channelId, authorId, body, parentId } = event.message;
    if (!readable.has(channelId) || (parentId && !loaded.has(parentId))) return [];
    return [
      {
        at,
        type,
        message: { id, channelId, authorId, body, ...(parentId && { parentId }), ...photosOf(event.message) },
      },
    ];
  }
  return [];
}
