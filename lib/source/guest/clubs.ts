import { type Club, type Home, isOpen, type OpenChannel } from "../../domain/chat.ts";
import { type ChannelEntry, MAX_CLUBS } from "../../domain/club.ts";
import { NoAccess } from "../chat-source.ts";
import type { ClubsBackend } from "../clubs.ts";

type Rooms = {
  onNew: (channelId: string) => void;
  onGone: (channelId: string) => void;
  onJoin: (channelId: string) => void;
};

/** The same rules as the database's, for one person whose changes nobody else sees. */
export function createGuestClubs(
  { viewerId, people, clubs: initial }: Home & { viewerId: string },
  { onNew, onGone, onJoin }: Rooms,
): ClubsBackend & { isIn: (channelId: string) => boolean } {
  let clubs = initial;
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

  const isTaken = (club: Club, name: string, exceptId?: string) =>
    [...club.channels.filter(isOpen), ...club.unjoined].some(
      (channel) => !channel.isPrivate && channel.name === name && channel.id !== exceptId,
    );

  function put(clubId: string, channel: OpenChannel): ChannelEntry {
    update(clubId, ({ channels }) => ({ channels: channels.map((item) => (item.id === channel.id ? channel : item)) }));
    return { channelId: channel.id };
  }

  return {
    isIn: (channelId) => clubs.some((club) => openIn(club, channelId)),
    fetchHome: async () => ({ clubs, people }),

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

    async removeFromChannel(channelId, personId) {
      const { club, channel } = find(channelId);
      if (personId !== viewerId) {
        if (club.role === "member") throw new NoAccess();
        return put(club.id, { ...channel, memberIds: channel.memberIds.filter((id) => id !== personId) });
      }
      const { name, topic, isPrivate } = channel;
      // The sample channels don't count the guest.
      const members = channel.memberIds.filter((id) => id !== viewerId).length;
      const rest = (channels: Club["channels"]) => channels.filter(({ id }) => id !== channelId);
      if (!isPrivate) {
        left.set(channelId, channel);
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
