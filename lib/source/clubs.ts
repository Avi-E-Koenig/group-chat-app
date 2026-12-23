import { type GivenRole, type Home, isOpen, type Row } from "../domain/chat.ts";
import type { ChannelDetails, ChannelEntry, ClubDetails, Entry } from "../domain/club.ts";
import { type MeetupDetails, type MeetupEntry, withAnswer } from "../domain/meetup.ts";
import { type Level, type QuietHours, withLevel, withMute, withQuietHours } from "../domain/notify.ts";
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
  /** Whether the viewer is going, until it starts. Safe to repeat. */
  setGoing: (meetupId: string, on: boolean) => Promise<MeetupEntry>;
  /** The viewer has the channel's meet-up in front of them, with the change from `newsAt`. */
  seeMeetups: (channelId: string, newsAt: string) => Promise<unknown>;
  /** The viewer's own. */
  editProfile: (details: ProfileDetails) => Promise<unknown>;
  /** The viewer's own, for a channel or a direct message they are in. Safe to repeat, like the two below. */
  setLevel: (channelId: string, level: Level) => Promise<unknown>;
  setClubMuted: (clubId: string, on: boolean) => Promise<unknown>;
  /** Null for none. */
  setQuietHours: (hours: QuietHours | null) => Promise<unknown>;
  /** Until when someone is quiet, as ISO 8601. Null when they aren't now, whatever the reason. */
  fetchQuietUntil: (personId: string) => Promise<string | null>;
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
  /** Shows at once, and goes back if it didn't work. Only the last of several quick answers counts. */
  setGoing: (meetupId: string, on: boolean) => Promise<MeetupEntry | null>;
  seeMeetups: (channelId: string, newsAt: string) => Promise<boolean>;
  editProfile: (details: ProfileDetails) => Promise<boolean>;
  /** These show at once, and go back if it didn't work. Only the last of several quick changes counts. */
  setLevel: (channelId: string, level: Level) => Promise<boolean>;
  setClubMuted: (clubId: string, on: boolean) => Promise<boolean>;
  setQuietHours: (hours: QuietHours | null) => Promise<boolean>;
  fetchQuietUntil: ClubsBackend["fetchQuietUntil"];
  sendDirect: (...args: Parameters<ClubsBackend["sendDirect"]>) => Promise<ChannelEntry | null>;
};

/** A setting on its way: what it makes of `home`, and how to save it. */
type Wish = { apply: (home: Home) => Home; save: () => Promise<unknown>; done?: Promise<boolean> };

const RETRY_MS = [1000, 2000, 5000, 10_000, 30_000];

/** `onChange` runs after the clubs, channels or people in them have changed, with how they were before. */
export function createClubs(viewerId: string, backend: ClubsBackend, home: Home, onChange: (before: Home) => void) {
  const listeners = new Set<() => void>();
  /** The newest message, by channel and author, that made us look for someone who isn't in the club. */
  const looked = new Map<string, number>();
  /** Answers on their way, by meet-up: whether the viewer wants to be going. */
  const answers = new Map<string, { on: boolean; done?: Promise<MeetupEntry | null> }>();
  /** Settings on their way, by what they are of. */
  const wishes = new Map<string, Wish>();
  /** `home` with all of those in it. */
  let shown = home;
  let running: Promise<boolean> | null = null;
  let next: Promise<boolean> | null = null;
  let failures = 0;
  let retryTimer: ReturnType<typeof setTimeout> | undefined;

  function publish() {
    shown = [...answers].reduce((all, [meetupId, { on }]) => answered(all, meetupId, viewerId, on), home);
    for (const { apply } of wishes.values()) shown = apply(shown);
    for (const listener of listeners) listener();
  }

  /** One request at a time for a meet-up, or they could arrive in another order. */
  async function sendAnswer(meetupId: string, answer: { on: boolean }): Promise<MeetupEntry | null> {
    /** What the server has for certain. */
    let saved: boolean | undefined;
    for (;;) {
      const { on } = answer;
      const entry = await backend.setGoing(meetupId, on).catch(() => null);
      if (entry && "channelId" in entry) saved = on;
      if (answer.on !== on) continue;
      const isFresh = await refresh();
      if (answer.on !== on) continue;
      // It was saved, so it doesn't go back only because we couldn't look.
      if (!isFresh && saved !== undefined) home = answered(home, meetupId, viewerId, saved);
      answers.delete(meetupId);
      publish();
      // The reply got lost, but not the answer.
      const channel = isFresh && !entry ? findMeetup(home, meetupId) : undefined;
      return channel?.meetup?.goingIds.includes(viewerId) === on ? { channelId: channel.id } : entry;
    }
  }

  function wish(key: string, { apply, save }: Pick<Wish, "apply" | "save">): Promise<boolean> {
    const current: Wish = wishes.get(key) ?? { apply, save };
    Object.assign(current, { apply, save });
    wishes.set(key, current);
    publish();
    return (current.done ??= sendWish(key, current));
  }

  /** One request at a time for each setting, for the same reason. */
  async function sendWish(key: string, current: Wish): Promise<boolean> {
    for (;;) {
      const { save, apply } = current;
      const isSaved = await save().then(
        () => true,
        () => false,
      );
      if (current.save !== save) continue;
      const isFresh = await refresh();
      if (current.save !== save) continue;
      if (isSaved && !isFresh) home = apply(home);
      wishes.delete(key);
      publish();
      return isSaved;
    }
  }

  async function load(): Promise<boolean> {
    clearTimeout(retryTimer);
    try {
      const latest = await backend.fetchHome();
      failures = 0;
      if (JSON.stringify(latest) === JSON.stringify(home)) return true;
      const before = home;
      home = latest;
      publish();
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
    getHome: () => shown,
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
    setGoing(meetupId, on) {
      const waiting = answers.get(meetupId);
      const answer: { on: boolean; done?: Promise<MeetupEntry | null> } = waiting ?? { on };
      answer.on = on;
      answers.set(meetupId, answer);
      publish();
      return (answer.done ??= sendAnswer(meetupId, answer));
    },
    seeMeetups: (...args) => change(() => backend.seeMeetups(...args).then(() => true), false),
    editProfile: (details) => change(() => backend.editProfile(details).then(() => true), false),
    setLevel: (channelId, level) =>
      wish(`level ${channelId}`, {
        apply: (home) => withLevel(home, channelId, level),
        save: () => backend.setLevel(channelId, level),
      }),
    setClubMuted: (clubId, on) =>
      wish(`mute ${clubId}`, {
        apply: (home) => withMute(home, clubId, on),
        save: () => backend.setClubMuted(clubId, on),
      }),
    setQuietHours: (hours) =>
      wish("quiet hours", {
        apply: (home) => withQuietHours(home, hours),
        save: () => backend.setQuietHours(hours),
      }),
    fetchQuietUntil: (personId) => backend.fetchQuietUntil(personId),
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

const findMeetup = ({ clubs }: Home, meetupId: string) =>
  clubs.flatMap(({ channels }) => channels.filter(isOpen)).find(({ meetup }) => meetup?.id === meetupId);

/** Not in one that was canceled meanwhile: the answer is about to be refused. */
function answered(home: Home, meetupId: string, viewerId: string, on: boolean): Home {
  const clubs = home.clubs.map((club) => {
    const channels = club.channels.map((channel) => {
      if (!isOpen(channel) || channel.meetup?.id !== meetupId || channel.meetup.canceledReason !== null) return channel;
      return { ...channel, meetup: withAnswer(channel.meetup, viewerId, on) };
    });
    return channels.some((channel, index) => channel !== club.channels[index]) ? { ...club, channels } : club;
  });
  return { ...home, clubs };
}
