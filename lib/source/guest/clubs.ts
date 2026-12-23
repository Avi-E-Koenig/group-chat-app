import { type Club, type Home, isOpen, type OpenChannel } from "../../domain/chat.ts";
import { type ChannelEntry, mayRemove, MAX_CLUBS } from "../../domain/club.ts";
import { mayManage, type Meetup, type MeetupDetails, momentOf, refuseStart, withAnswer } from "../../domain/meetup.ts";
import { levelIn, withLevel, withMute } from "../../domain/notify.ts";
import { NoAccess } from "../chat-source.ts";
import type { ClubsBackend } from "../clubs.ts";

type Rooms = {
  onNew: (channelId: string) => void;
  onGone: (channelId: string) => void;
  onJoin: (channelId: string) => void;
  onSend: (message: { channelId: string; clientMsgId: string; body: string }) => void;
};

/** The same rules as the database's, for one person whose changes nobody else sees. */
export function createGuestClubs(
  { viewerId, people, clubs: initial, quietHours: initialHours }: Home & { viewerId: string },
  { onNew, onGone, onJoin, onSend }: Rooms,
): ClubsBackend & {
  /** Someone from the script says whether they are going. True when that changed something. */
  answerAs: (personId: string, meetupId: string, on: boolean) => boolean;
} & {
  isIn: (channelId: string) => boolean;
  isDirect: (channelId: string) => boolean;
  isClosed: (channelId: string) => boolean;
  isMuted: (channelId: string) => boolean;
} {
  let clubs = initial;
  let quietHours = initialHours;
  /** Public channels the guest left, to come back to. */
  const left = new Map<string, OpenChannel>();

  const openIn = (club: Club, channelId: string) => club.channels.filter(isOpen).find(({ id }) => id === channelId);

  function update(clubId: string, change: (club: Club) => Partial<Club>) {
    clubs = clubs.map((club) => (club.id === clubId ? { ...club, ...change(club) } : club));
  }

  /** The channel and its club, if the guest is in it. */
  function find(channelId: string) {
    for (const club of clubs) {
      const channel = openIn(club, channelId);
      if (channel) return { club, channel };
    }
    throw new NoAccess();
  }

  function findClub(clubId: string): Club {
    const club = clubs.find(({ id }) => id === clubId);
    if (!club) throw new NoAccess();
    return club;
  }

  /** With everything the guest had in it. */
  function drop(club: Club) {
    for (const { id } of [...club.channels, ...club.unjoined, ...club.directMessages]) {
      onGone(id);
      left.delete(id);
    }
    clubs = clubs.filter(({ id }) => id !== club.id);
  }

  /** No longer going to what hasn't started yet. Who went stays as it was. */
  function withoutPerson(channel: OpenChannel, personId: string): OpenChannel {
    const memberIds = channel.memberIds.filter((id) => id !== personId);
    const { meetup } = channel;
    if (!meetup?.goingIds.includes(personId) || Date.parse(meetup.startsAt) <= Date.now())
      return { ...channel, memberIds };
    const goingIds = meetup.goingIds.filter((id) => id !== personId);
    return { ...channel, memberIds, meetup: { ...meetup, goingIds, rev: meetup.rev + 1 } };
  }

  const timesOf = (details: MeetupDetails) => ({
    ...details,
    startsAt: new Date(momentOf(details.startsLocal, details.timeZone)!).toISOString(),
  });

  /** One in a channel the guest is in, and why it can't be changed any more. */
  function findMeetup(meetupId: string) {
    for (const club of clubs) {
      const channel = club.channels.filter(isOpen).find(({ meetup }) => meetup?.id === meetupId);
      if (!channel?.meetup) continue;
      const { meetup } = channel;
      const refusal: "canceled" | "already-started" | null =
        meetup.canceledReason !== null
          ? "canceled"
          : Date.parse(meetup.startsAt) <= Date.now()
            ? "already-started"
            : null;
      const save = (changes: Partial<Meetup>) =>
        put(club.id, { ...channel, meetup: { ...meetup, ...changes, rev: meetup.rev + 1 } }) as { channelId: string };
      return { club, channel, meetup, refusal, save };
    }
    throw new NoAccess();
  }

  function findManaged(meetupId: string) {
    const found = findMeetup(meetupId);
    if (!mayManage(found.club, found.channel, found.meetup, viewerId)) throw new NoAccess();
    return found;
  }

  const isTaken = (club: Club, name: string, exceptId?: string) =>
    [...club.channels.filter(isOpen), ...club.unjoined].some(
      (channel) => !channel.isPrivate && channel.name === name && channel.id !== exceptId,
    );

  function put(clubId: string, channel: OpenChannel): ChannelEntry {
    update(clubId, ({ channels }) => ({ channels: channels.map((item) => (item.id === channel.id ? channel : item)) }));
    return { channelId: channel.id };
  }

  return {
    isIn: (channelId) =>
      clubs.some((club) => openIn(club, channelId) || club.directMessages.some(({ id }) => id === channelId)),
    isDirect: (channelId) => clubs.some(({ directMessages }) => directMessages.some(({ id }) => id === channelId)),
    /** The other person has left. */
    isClosed: (channelId) =>
      clubs.some(({ directMessages }) => directMessages.some(({ id, personId }) => id === channelId && !personId)),
    isMuted: (channelId) =>
      clubs.some((club) => {
        const channel = openIn(club, channelId);
        return channel !== undefined && levelIn(club, channel) === "muted";
      }),
    fetchHome: async () => ({ clubs, people, ...(quietHours && { quietHours }) }),

    async create(details) {
      if (clubs.length >= MAX_CLUBS) return { refusal: "too-many-clubs" };
      const [clubId, channelId] = [crypto.randomUUID(), crypto.randomUUID()];
      const memberIds = [viewerId];
      onNew(channelId);
      const main = { id: channelId, isPrivate: false, name: "general", topic: "", memberIds };
      clubs = [
        ...clubs,
        {
          id: clubId,
          ...details,
          role: "owner",
          memberIds,
          ownerId: viewerId,
          adminIds: [],
          channels: [{ ...main, isMain: true, createdBy: viewerId }],
          unjoined: [],
          directMessages: [],
        },
      ];
      return { clubId };
    },

    async edit(clubId, details) {
      if (clubs.find(({ id }) => id === clubId)?.role !== "owner") throw new NoAccess();
      update(clubId, () => details);
    },

    /** Nobody else can come into a guest's own copy. */
    resetInvite: () => Promise.reject(new NoAccess()),
    /** A guest has no name of their own. */
    editProfile: () => Promise.reject(new NoAccess()),

    async setLevel(channelId, level) {
      const isDirect = clubs.some(({ directMessages }) => directMessages.some(({ id }) => id === channelId));
      if (isDirect ? level === "mentions" : !find(channelId)) throw new NoAccess();
      clubs = withLevel({ clubs, people }, channelId, level).clubs;
    },
    async setClubMuted(clubId, on) {
      findClub(clubId);
      clubs = withMute({ clubs, people }, clubId, on).clubs;
    },
    async setQuietHours(hours) {
      quietHours = hours ?? undefined;
    },
    // The people in the sample have none.
    fetchQuietUntil: async () => null,

    async removeFromClub(clubId, personId) {
      const club = findClub(clubId);
      if (club.ownerId === personId || !(personId === viewerId || mayRemove(club, personId))) throw new NoAccess();
      if (personId === viewerId) return drop(club);
      update(clubId, ({ memberIds, adminIds, channels, directMessages }) => ({
        directMessages: directMessages.map((dm) => (dm.personId === personId ? { ...dm, personId: null } : dm)),
        memberIds: memberIds.filter((id) => id !== personId),
        adminIds: adminIds.filter((id) => id !== personId),
        channels: channels.map((channel) => (isOpen(channel) ? withoutPerson(channel, personId) : channel)),
      }));
    },

    async setRole(clubId, personId, role) {
      const club = findClub(clubId);
      if (club.role !== "owner" || personId === viewerId || !club.memberIds.includes(personId)) throw new NoAccess();
      update(clubId, ({ adminIds }) => {
        const others = adminIds.filter((id) => id !== personId);
        return { adminIds: role === "admin" ? [...others, personId] : others };
      });
    },

    async deleteClub(clubId) {
      const club = findClub(clubId);
      if (club.role !== "owner") throw new NoAccess();
      drop(club);
    },

    async createChannel(clubId, { name, topic, isPrivate }) {
      const club = clubs.find(({ id }) => id === clubId);
      if (!club) throw new NoAccess();
      if (!isPrivate && isTaken(club, name)) return { refusal: "name-taken" };
      const id = crypto.randomUUID();
      onNew(id);
      const channel = { id, name, topic, isPrivate, isMain: false, createdBy: viewerId, memberIds: [viewerId] };
      update(clubId, ({ channels }) => ({ channels: [...channels, channel] }));
      return { channelId: id };
    },

    async sendDirect(clubId, { personId, ...message }) {
      const club = findClub(clubId);
      if (personId === viewerId || !club.memberIds.includes(personId)) throw new NoAccess();
      const existing = club.directMessages.find((dm) => dm.personId === personId);
      const channelId = existing?.id ?? crypto.randomUUID();
      if (!existing) {
        onNew(channelId);
        update(clubId, ({ directMessages }) => ({ directMessages: [{ id: channelId, personId }, ...directMessages] }));
      }
      onSend({ channelId, ...message });
      return { channelId };
    },

    async editChannel(channelId, { name, topic }) {
      const { club, channel } = find(channelId);
      if (!channel.isPrivate && isTaken(club, name, channelId)) return { refusal: "name-taken" };
      return put(club.id, { ...channel, name, topic });
    },

    async deleteChannel(channelId) {
      const { club, channel } = find(channelId);
      if (channel.isMain || (channel.createdBy !== viewerId && club.role === "member")) throw new NoAccess();
      onGone(channelId);
      update(club.id, ({ channels }) => ({ channels: channels.filter(({ id }) => id !== channelId) }));
      return { channelId };
    },

    async addToChannel(channelId, personId) {
      if (personId !== viewerId) {
        const { club, channel } = find(channelId);
        if (!club.memberIds.includes(personId)) throw new NoAccess();
        const memberIds = [...new Set([...channel.memberIds, personId])];
        return put(club.id, { ...channel, memberIds });
      }
      const club = clubs.find(({ unjoined }) => unjoined.some(({ id }) => id === channelId));
      const channel = left.get(channelId);
      if (!club || !channel) throw new NoAccess();
      left.delete(channelId);
      onJoin(channelId);
      update(club.id, ({ channels, unjoined }) => ({
        channels: [...channels, channel],
        unjoined: unjoined.filter(({ id }) => id !== channelId),
      }));
      return { channelId };
    },

    async planMeetup(channelId, details) {
      const { club, channel } = find(channelId);
      const { meetup } = channel;
      if (meetup && meetup.canceledReason === null && Date.parse(meetup.startsAt) > Date.now())
        return { refusal: "already-planned" };
      const refusal = refuseStart(details, Date.now());
      if (refusal) return { refusal };
      const planned: Meetup = {
        ...timesOf(details),
        ...{ id: crypto.randomUUID(), organizerId: viewerId, goingIds: [viewerId], canceledReason: null, rev: 0 },
      };
      put(club.id, { ...channel, meetup: planned });
      return { channelId };
    },

    async editMeetup(meetupId, details) {
      const { meetup, refusal, save } = findManaged(meetupId);
      if (refusal) return { refusal };
      const isMoved = details.startsLocal !== meetup.startsLocal || details.timeZone !== meetup.timeZone;
      const why = isMoved ? refuseStart(details, Date.now()) : null;
      return why ? { refusal: why } : save(isMoved ? timesOf(details) : details);
    },

    async cancelMeetup(meetupId, canceledReason) {
      const { refusal, save } = findManaged(meetupId);
      return refusal ? { refusal } : save({ canceledReason });
    },

    async setGoing(meetupId, on) {
      const { channel, meetup, refusal, save } = findMeetup(meetupId);
      if (refusal) return { refusal };
      const next = withAnswer(meetup, viewerId, on);
      return next === meetup ? { channelId: channel.id } : save(next);
    },
    // Nobody else changes a meet-up in the guest's copy.
    async seeMeetups() {},
    answerAs(personId, meetupId, on) {
      for (const channel of clubs.flatMap(({ channels }) => channels.filter(isOpen))) {
        if (channel.meetup?.id !== meetupId || !channel.memberIds.includes(personId)) continue;
        const { meetup, refusal, save } = findMeetup(meetupId);
        const next = withAnswer(meetup, personId, on);
        if (refusal || next === meetup) return false;
        save(next);
        return true;
      }
      return false;
    },

    async removeFromChannel(channelId, personId) {
      const { club, channel } = find(channelId);
      if (personId !== viewerId) {
        if (!mayRemove(club, personId)) throw new NoAccess();
        return put(club.id, withoutPerson(channel, personId));
      }
      const { name, topic, isPrivate } = channel;
      // The sample channels don't count the guest.
      const members = channel.memberIds.filter((id) => id !== viewerId).length;
      const rest = (channels: Club["channels"]) => channels.filter(({ id }) => id !== channelId);
      if (!isPrivate) {
        left.set(channelId, {
          ...withoutPerson(channel, viewerId),
          memberIds: channel.memberIds,
          level: undefined,
        });
        const listed = { id: channelId, name, topic, isPrivate, members };
        update(club.id, ({ channels, unjoined }) => ({ channels: rest(channels), unjoined: [...unjoined, listed] }));
      } else {
        // With nobody left it's deleted, and otherwise it stays as a lock where it is mentioned.
        onGone(channelId);
        const hidden = members > 0 ? [{ id: channelId, isPrivate: true as const }] : [];
        update(club.id, ({ channels }) => ({ channels: [...rest(channels), ...hidden] }));
      }
      return { channelId };
    },
  };
}
