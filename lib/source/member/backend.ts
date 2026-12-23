import type { Row } from "../../domain/chat.ts";
import { type Backend, NoAccess } from "../chat-source.ts";
import { createLive, LiveFull, SignedOut } from "./live.ts";

/**
 * A dead connection can swallow a request without an error, for minutes. Giving up means a send says that it failed,
 * and catching up starts again.
 */
const GIVE_UP_MS = 10_000;

type Options = {
  viewerId: string;
  /** Nobody is signed in any more, or someone else is. */
  onSignedOut: () => void;
};

/** Postgres through the server, with Ably to say when to look. */
export function createMemberBackend({ viewerId, onSignedOut }: Options): Backend {
  async function request(path: string, init?: RequestInit) {
    const response = await fetch(path, {
      ...init,
      headers: { "x-viewer": viewerId },
      signal: AbortSignal.timeout(GIVE_UP_MS),
    });
    if (response.status === 401) {
      onSignedOut();
      throw new SignedOut();
    }
    if (response.status === 404) throw new NoAccess();
    // 409 has a reason to show.
    if (!response.ok && response.status !== 409) throw new Error(`${path} answered ${response.status}`);
    return response;
  }
  const get = async (path: string) => (await request(path)).json();
  const pathOf = (channelId: string) => `/api/channels/${encodeURIComponent(channelId)}`;
  const threadPath = (channelId: string, threadId: string) =>
    `${pathOf(channelId)}/threads/${encodeURIComponent(threadId)}`;

  const write = async <T = Row>(method: string, path: string, body?: object): Promise<T> =>
    (await request(path, { method, body: JSON.stringify(body) })).json();

  return {
    viewerId,
    clubs: {
      fetchHome: () => get("/api/clubs"),
      create: (details) => write("POST", "/api/clubs", details),
      edit: (clubId, details) => write("PATCH", `/api/clubs/${encodeURIComponent(clubId)}`, details),
      resetInvite: (clubId) => write("POST", `/api/clubs/${encodeURIComponent(clubId)}/invite`),
      removeFromClub: (clubId, personId, resetLink) =>
        write("DELETE", `/api/clubs/${encodeURIComponent(clubId)}/members`, { personId, resetLink }),
      setRole: (clubId, personId, role) =>
        write("PATCH", `/api/clubs/${encodeURIComponent(clubId)}/members`, { personId, role }),
      deleteClub: (clubId) => write("DELETE", `/api/clubs/${encodeURIComponent(clubId)}`),
      createChannel: (clubId, details) => write("POST", `/api/clubs/${encodeURIComponent(clubId)}/channels`, details),
      editChannel: (channelId, details) => write("PATCH", pathOf(channelId), details),
      deleteChannel: (channelId) => write("DELETE", pathOf(channelId)),
      addToChannel: (channelId, personId) => write("POST", `${pathOf(channelId)}/members`, { personId }),
      sendDirect: (clubId, message) => write("POST", `/api/clubs/${encodeURIComponent(clubId)}/messages`, message),
      removeFromChannel: (channelId, personId) => write("DELETE", `${pathOf(channelId)}/members`, { personId }),
      planMeetup: (channelId, details) => write("POST", `${pathOf(channelId)}/meetup`, details),
      editMeetup: (meetupId, details) => write("PATCH", `/api/meetups/${encodeURIComponent(meetupId)}`, details),
      cancelMeetup: (meetupId, reason) =>
        write("POST", `/api/meetups/${encodeURIComponent(meetupId)}/cancel`, { reason }),
      setGoing: (meetupId, on) => write("PUT", `/api/meetups/${encodeURIComponent(meetupId)}/going`, { on }),
      seeMeetups: (channelId, upTo) => write("POST", `${pathOf(channelId)}/meetup/seen`, { upTo }),
      editProfile: (details) => write("PATCH", "/api/profile", details),
      setLevel: (channelId, level) => write("PUT", `${pathOf(channelId)}/level`, { level }),
      setClubMuted: (clubId, on) => write("PUT", `/api/clubs/${encodeURIComponent(clubId)}/mute`, { on }),
      setQuietHours: (hours) => write("PUT", "/api/profile/quiet-hours", { hours }),
      fetchQuietUntil: async (personId) => (await get(`/api/people/${encodeURIComponent(personId)}/quiet`)).until,
    },
    fetchMessages: (channelId, after) => get(`${pathOf(channelId)}/messages${after === null ? "" : `?after=${after}`}`),
    fetchOlder: (channelId, before, from) =>
      get(`${pathOf(channelId)}/messages?before=${before}${from === null ? "" : `&from=${from}`}`),
    fetchThread: (channelId, threadId) => get(threadPath(channelId, threadId)),
    fetchWindow(channelId, threadId, at) {
      const query = new URLSearchParams({ ...at, ...(threadId !== undefined && { thread: threadId }) } as Record<
        string,
        string
      >);
      return get(`${pathOf(channelId)}/window?${query}`);
    },
    searchMessages: (clubId, text, from) =>
      write("POST", `/api/clubs/${encodeURIComponent(clubId)}/search`, { text, from }),
    fetchUnread: () => get("/api/unread"),
    async markRead(channelId, seq) {
      // Reading the last message and closing the tab still counts.
      await request(`${pathOf(channelId)}/read`, { method: "POST", body: JSON.stringify({ seq }), keepalive: true });
    },
    async markThreadRead(channelId, threadId, seq) {
      const body = JSON.stringify({ seq });
      await request(`${threadPath(channelId, threadId)}/read`, { method: "POST", body, keepalive: true });
    },
    // Not server actions: Next.js runs those one at a time, so one that hangs would hold up every later one.
    send: ({ channelId, ...message }) => write("POST", `${pathOf(channelId)}/messages`, message),
    edit: ({ id, body }) => write("PATCH", `/api/messages/${encodeURIComponent(id)}`, { body }),
    remove: ({ id }) => write("DELETE", `/api/messages/${encodeURIComponent(id)}`),
    react: ({ id, emoji, on }) => write("PUT", `/api/messages/${encodeURIComponent(id)}/reactions`, { emoji, on }),
    ...createLive(viewerId, {
      async getToken() {
        const token = await get("/api/ably/token");
        if (token.refusal) throw new LiveFull();
        return token;
      },
    }),
  };
}
