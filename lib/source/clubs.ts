import type { GivenRole, Home, Row } from "../domain/chat.ts";
import type { ChannelDetails, ChannelEntry, ClubDetails, Entry } from "../domain/club.ts";
import type { MeetupDetails, MeetupEntry } from "../domain/meetup.ts";
import type { ProfileDetails } from "../domain/profile.ts";

export type ClubsBackend = {
  fetchHome: () => Promise<Home>;
  create: (details: ClubDetails) => Promise<Entry>;
  /** From here on, everything throws when they may not. */
  edit: (clubId: string, details: ClubDetails) => Promise<unknown>;
  resetInvite: (clubId: string) => Promise<unknown>;
  /** Themselves to leave, or someone they may take out. The link can be reset along with it, to keep them out. */
  removeFromClub: (clubId: string, personId: string, resetLink: boolean) => Promise<unknown>;
  setRole: (clubId: string, personId: string, role: GivenRole) => Promise<unknown>;
  deleteClub: (clubId: string) => Promise<unknown>;
  createChannel: (clubId: string, details: ChannelDetails & { isPrivate: boolean }) => Promise<ChannelEntry>;
  editChannel: (channelId: string, details: ChannelDetails) => Promise<ChannelEntry>;
  deleteChannel: (channelId: string) => Promise<ChannelEntry>;
  /** Themselves into a public channel, or someone from the club into one they are in. */
  addToChannel: (channelId: string, personId: string) => Promise<ChannelEntry>;
  /** Themselves to leave, or someone they may take out. */
  removeFromChannel: (channelId: string, personId: string) => Promise<ChannelEntry>;
  /** In a channel they are in, when there is none ahead. */
  planMeetup: (channelId: string, details: MeetupDetails) => Promise<MeetupEntry>;
  /** Until it starts, by those who may. */
  editMeetup: (meetupId: string, details: MeetupDetails) => Promise<MeetupEntry>;
  cancelMeetup: (meetupId: string, reason: string) => Promise<MeetupEntry>;
  /** The viewer's own. */
  editProfile: (details: ProfileDetails) => Promise<unknown>;
  /** To someone in the club, which starts a conversation if they have none there. Stores a `clientMsgId` once. */
  sendDirect: (clubId: string, message: DirectDraft) => Promise<ChannelEntry>;
};
export type DirectDraft = { personId: string; clientMsgId: string; body: string };

export type ClubsStore = {
  /** The same object until something changes. */
  getHome: () => Home;
  subscribe: (listener: () => void) => () => void;
  /** Null when it didn't work. Once it answers, the new club is there. */
  create: (details: ClubDetails) => Promise<Entry | null>;
  edit: (clubId: string, details: ClubDetails) => Promise<boolean>;
  resetInvite: (clubId: string) => Promise<boolean>;
  removeFromClub: (...args: Parameters<ClubsBackend["removeFromClub"]>) => Promise<boolean>;
  setRole: (...args: Parameters<ClubsBackend["setRole"]>) => Promise<boolean>;
  deleteClub: (clubId: string) => Promise<boolean>;
  createChannel: (...args: Parameters<ClubsBackend["createChannel"]>) => Promise<ChannelEntry | null>;
  editChannel: (...args: Parameters<ClubsBackend["editChannel"]>) => Promise<ChannelEntry | null>;
  deleteChannel: (...args: Parameters<ClubsBackend["deleteChannel"]>) => Promise<ChannelEntry | null>;
  addToChannel: (...args: Parameters<ClubsBackend["addToChannel"]>) => Promise<ChannelEntry | null>;
  removeFromChannel: (...args: Parameters<ClubsBackend["removeFromChannel"]>) => Promise<ChannelEntry | null>;
  planMeetup: (...args: Parameters<ClubsBackend["planMeetup"]>) => Promise<MeetupEntry | null>;
  editMeetup: (...args: Parameters<ClubsBackend["editMeetup"]>) => Promise<MeetupEntry | null>;
  cancelMeetup: (...args: Parameters<ClubsBackend["cancelMeetup"]>) => Promise<MeetupEntry | null>;
  editProfile: (details: ProfileDetails) => Promise<boolean>;
  sendDirect: (...args: Parameters<ClubsBackend["sendDirect"]>) => Promise<ChannelEntry | null>;
};

const RETRY_MS = [1000, 2000, 5000, 10_000, 30_000];

/** `onChange` runs after the clubs, channels or people in them have changed, with how they were before. */
export function createClubs(viewerId: string, backend: ClubsBackend, home: Home, onChange: (before: Home) => void) {
  const listeners = new Set<() => void>();
  /** The newest message, by channel and author, that made us look for someone who isn't in the club. */
  const looked = new Map<string, number>();
  let running: Promise<boolean> | null = null;
  let next: Promise<boolean> | null = null;
  let failures = 0;
  let retryTimer: ReturnType<typeof setTimeout> | undefined;

  async function load(): Promise<boolean> {
    clearTimeout(retryTimer);
    try {
      const latest = await backend.fetchHome();
      failures = 0;
      if (JSON.stringify(latest) === JSON.stringify(home)) return true;
      const before = home;
      home = latest;
      for (const listener of listeners) listener();
      onChange(before);
      return true;
    } catch {
      retryTimer = setTimeout(refresh, RETRY_MS[Math.min(failures++, RETRY_MS.length - 1)]);
      return false;
    }
  }

  /** Settles once an answer that was asked for from now on has arrived, or false. One request at a time. */
  function refresh(): Promise<boolean> {
    if (!running) return (running = load().finally(() => (running = null)));
    return (next ??= running.then(() => {
      next = null;
      return refresh();
    }));
  }

  /**
   * Looks again either way: a request that seemed to fail may still have arrived. It only counts as done once what it
   * changed is here: a new invite link that can't be shown would leave the old one on screen.
   */
  async function change<T>(request: () => Promise<T>, failed: T): Promise<T> {
    const result = await request().catch(() => failed);
    return (await refresh()) ? result : failed;
  }

  const store: ClubsStore = {
    getHome: () => home,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    create: (details) => change<Entry | null>(() => backend.create(details), null),
    edit: (clubId, details) => change(() => backend.edit(clubId, details).then(() => true), false),
    resetInvite: (clubId) => change(() => backend.resetInvite(clubId).then(() => true), false),
    removeFromClub: (...args) => change(() => backend.removeFromClub(...args).then(() => true), false),
    setRole: (...args) => change(() => backend.setRole(...args).then(() => true), false),
    deleteClub: (clubId) => change(() => backend.deleteClub(clubId).then(() => true), false),
    createChannel: (...args) => change<ChannelEntry | null>(() => backend.createChannel(...args), null),
    editChannel: (...args) => change<ChannelEntry | null>(() => backend.editChannel(...args), null),
    deleteChannel: (...args) => change<ChannelEntry | null>(() => backend.deleteChannel(...args), null),
    addToChannel: (...args) => change<ChannelEntry | null>(() => backend.addToChannel(...args), null),
    removeFromChannel: (...args) => change<ChannelEntry | null>(() => backend.removeFromChannel(...args), null),
    planMeetup: (...args) => change<MeetupEntry | null>(() => backend.planMeetup(...args), null),
    editMeetup: (...args) => change<MeetupEntry | null>(() => backend.editMeetup(...args), null),
    cancelMeetup: (...args) => change<MeetupEntry | null>(() => backend.cancelMeetup(...args), null),
    editProfile: (details) => change(() => backend.editProfile(details).then(() => true), false),
    sendDirect: (...args) => change<ChannelEntry | null>(() => backend.sendDirect(...args), null),
  };

  return {
    store,
    refresh,
    /**
     * Someone who isn't in the club has written: they have either just joined or left since. A newer message from them
     * is a reason to look again, and the same one isn't.
     */
    meet(channelId: string, rows: Pick<Row, "authorId" | "seq">[]) {
      const club = home.clubs.find(({ channels, directMessages }) =>
        [...channels, ...directMessages].some(({ id }) => id === channelId),
      );
      if (!club) return;
      let isNews = false;
      for (const { authorId, seq } of rows) {
        const key = `${channelId}:${authorId}`;
        if (authorId === viewerId || club.memberIds.includes(authorId) || seq <= (looked.get(key) ?? 0)) continue;
        looked.set(key, seq);
        isNews = true;
      }
      if (isNews) void refresh();
    },
  };
}
