import "server-only";
import clubsFile from "../../../data/sample-clubs.json" with { type: "json" };
import scriptFile from "../../../data/guest-script.json" with { type: "json" };
import type { Club, HiddenChannel, OpenChannel, Person, Row } from "../../domain/chat.ts";

export type ScriptEvent =
  | { at: number; type: "presence"; userId: string; presence: string }
  | { at: number; type: "typing"; channelId: string; userId: string; seconds: number }
  | { at: number; type: "message"; message: { id: string; channelId: string; authorId: string; body: string } };

export type GuestData = {
  /** When all of this "happened". The browser shifts every time by the distance to the real now. */
  now: string;
  viewerId: string;
  startClubId: string;
  startChannelId: string;
  people: Person[];
  online: string[];
  clubs: Club[];
  messages: Record<string, Row[]>;
  /** How far the guest has read in each channel, as a seq. */
  read: Record<string, number>;
  script: ScriptEvent[];
};

/** Stage 1 plays the arrival: someone comes online, types, and their message lands. */
const SCRIPT_EVENTS = 3;

/**
 * Everything a guest may see. Built field by field, so something new in the sample data stays private until
 * someone adds it here. Agents aren't part of the app, and thread replies wait for threads (stage 4).
 */
export function guestData(): GuestData {
  const guest = clubsFile.guest;
  const agents = new Set(clubsFile.users.filter((user) => "isAgent" in user && user.isAgent).map(({ id }) => id));
  const people = [...clubsFile.users.filter(({ id }) => !agents.has(id)), guest];
  const mentionsAgent = (body: string) => [...agents].some((id) => body.includes(`<@${id}>`));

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
    const isReply = "parentId" in message && message.parentId;
    if (!channel || isReply || agents.has(message.authorId) || mentionsAgent(message.body)) continue;
    const { id, authorId, body, createdAt } = message;
    channel.push({
      id,
      seq: channel.length + 1,
      authorId,
      body,
      createdAt,
      edited: "editedAt" in message && Boolean(message.editedAt),
      deleted: false,
      rev: 0,
    });
  }

  const read: Record<string, number> = {};
  for (const state of clubsFile.readState) {
    const rows = messages[placeOf(state)];
    if (!rows || state.userId !== guest.id) continue;
    read[placeOf(state)] = rows.filter(({ createdAt }) => createdAt <= state.lastReadAt).length;
  }

  return {
    now: clubsFile.now,
    viewerId: guest.id,
    startClubId: scriptFile.startClubId,
    startChannelId: scriptFile.startChannelId,
    people: people.map(({ id, displayName, avatarSeed }) => ({ id, name: displayName, avatarSeed: avatarSeed ?? id })),
    online: people.filter(({ presence }) => presence === "online").map(({ id }) => id),
    clubs,
    messages,
    read,
    script: (scriptFile.events.slice(0, SCRIPT_EVENTS) as ScriptEvent[]).flatMap((event) => pickEvent(event, readable)),
  };
}

/** The sample data has one field for channels and one for direct messages. */
const placeOf = (item: { channelId?: string | null; conversationId?: string | null }): string =>
  item.channelId ?? item.conversationId ?? "";

/** The script is private data too, until it's checked against the channels the guest is in. */
export function pickEvent(event: ScriptEvent, readable: ReadonlySet<string>): ScriptEvent[] {
  const { at, type } = event;
  if (type === "presence") return [{ at, type, userId: event.userId, presence: event.presence }];
  if (type === "typing") {
    const { channelId, userId, seconds } = event;
    return readable.has(channelId) ? [{ at, type, channelId, userId, seconds }] : [];
  }
  if (type === "message") {
    const { id, channelId, authorId, body } = event.message;
    return readable.has(channelId) ? [{ at, type, message: { id, channelId, authorId, body } }] : [];
  }
  return [];
}
