import type { Row } from "../../domain/chat.ts";
import type { Photo, PhotoRefusal } from "../../domain/photo.ts";
import { type Backend, NoAccess } from "../chat-source.ts";
import { type NewPhoto, PhotoRefused } from "../photos.ts";
import { createLive, LiveFull, SignedOut } from "./live.ts";
import { putFile } from "./put-file.ts";

/**
 * A dead connection can swallow a request without an error, for minutes. Giving up means a send says that it failed,
 * and catching up starts again.
 */
const GIVE_UP_MS = 10_000;
/** The server copies the files and reads them. */
const CHECKING_MS = 60_000;
/** A photo is on its way for longer than an answer. */
const DOWNLOAD_MS = 45_000;
/** Between the questions whether a photo is checked. */
const ASK_AGAIN_MS = 3000;

type Options = {
  viewerId: string;
  /** Nobody is signed in any more, or someone else is. */
  onSignedOut: () => void;
  /** Whether people can add and see photos. */
  photosOn: boolean;
};

/** Postgres through the server, with Ably to say when to look. */
export function createMemberBackend({ viewerId, onSignedOut, photosOn }: Options): Backend {
  async function request(path: string, init?: RequestInit, giveUpMs = GIVE_UP_MS) {
    const response = await fetch(path, {
      ...init,
      headers: { "x-viewer": viewerId },
      signal: AbortSignal.timeout(giveUpMs),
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

  const write = async <T = Row>(method: string, path: string, body?: object, giveUpMs?: number): Promise<T> =>
    (await request(path, { method, body: JSON.stringify(body) }, giveUpMs)).json();

  type Refused = { refusal: PhotoRefusal };
  const accepted = <T extends object>(answer: T | Refused): T => {
    if ("refusal" in answer) throw new PhotoRefused(answer.refusal);
    return answer;
  };

  /** Asking again is safe, and an answer can get lost after such an upload. */
  async function confirm(uploadId: string, signal: AbortSignal): Promise<Photo> {
    for (let attempt = 1; ; attempt++) {
      signal.throwIfAborted();
      try {
        const path = `/api/uploads/${encodeURIComponent(uploadId)}/confirm`;
        return accepted(await write<{ photo: Photo } | Refused>("POST", path, {}, CHECKING_MS)).photo;
      } catch (error) {
        const isOver = error instanceof PhotoRefused ? error.refusal !== "being-checked" : error instanceof NoAccess;
        if (isOver || error instanceof SignedOut || attempt === 4) throw error;
        await new Promise((resolve) => setTimeout(resolve, ASK_AGAIN_MS));
      }
    }
  }
  /** Both files are there, but no answer has said that they are checked. Trying again only asks for that. */
  const uploaded = new WeakMap<NewPhoto, string>();
  async function confirmUploaded(photo: NewPhoto, uploadId: string, signal: AbortSignal): Promise<Photo> {
    try {
      const done = await confirm(uploadId, signal);
      uploaded.delete(photo);
      return done;
    } catch (error) {
      // These need another upload.
      const isRefused = error instanceof PhotoRefused && ["not-uploaded", "not-a-photo"].includes(error.refusal);
      if (isRefused || error instanceof NoAccess) uploaded.delete(photo);
      throw error;
    }
  }
  type UploadOptions = { signal: AbortSignal; onProgress: (bytes: number) => void };
  async function upload(channelId: string, photo: NewPhoto, { signal, onProgress }: UploadOptions): Promise<Photo> {
    const { full, preview } = photo;
    const earlier = uploaded.get(photo);
    if (earlier !== undefined) {
      try {
        return await confirmUploaded(photo, earlier, signal);
      } catch (error) {
        // Too old by now. If it is the channel that is gone, the next request says so.
        if (!(error instanceof NoAccess)) throw error;
      }
    }
    const planned = ({ type, size }: Blob) => ({ type, bytes: size });
    const files = { full: planned(full), preview: planned(preview) };
    type Plan = { uploadId: string; full: string; preview: string };
    const to = accepted(await write<Plan | Refused>("POST", `${pathOf(channelId)}/photos`, files));
    const sent = { full: 0, preview: 0 };
    const put = (version: "full" | "preview") =>
      putFile(to[version], photo[version], {
        signal,
        onProgress(bytes) {
          sent[version] = bytes;
          onProgress(sent.full + sent.preview);
        },
      });
    await Promise.all([put("full"), put("preview")]);
    uploaded.set(photo, to.uploadId);
    return confirmUploaded(photo, to.uploadId, signal);
  }

  return {
    viewerId,
    photos: photosOn
      ? {
          upload,
          links: (ids, version) => write("POST", "/api/photos/links", { ids, version }),
          async download(url) {
            const signal = AbortSignal.timeout(DOWNLOAD_MS);
            const response = await fetch(url, { signal, credentials: "omit", referrerPolicy: "no-referrer" });
            if (!response.ok) throw new Error(`The storage answered ${response.status}`);
            return response.blob();
          },
        }
      : null,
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
    fetchCardImages: async (ids) =>
      (await write<{ links?: { id: string; url: string }[] }>("POST", "/api/previews/links", { ids })).links ?? [],
    fetchUnread: () => get("/api/unread"),
    fetchActivity: (from) =>
      get(`/api/activity${from ? `?${new URLSearchParams({ before: from.createdAt, id: from.id })}` : ""}`),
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
