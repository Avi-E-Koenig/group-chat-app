import type { Row } from "../../domain/chat.ts";
import { type Backend, NoAccess } from "../chat-source.ts";
import { createLive, SignedOut } from "./live.ts";

export type SendResult = { status: "sent"; row: Row } | { status: "signed-out" } | { status: "refused" };

type Options = {
  viewerId: string;
  send: (viewerId: string, message: Parameters<Backend["send"]>[0]) => Promise<SendResult>;
  edit: (viewerId: string, message: Parameters<Backend["edit"]>[0]) => Promise<SendResult>;
  remove: (viewerId: string, message: Parameters<Backend["remove"]>[0]) => Promise<SendResult>;
  /** Nobody is signed in any more, or someone else is. */
  onSignedOut: () => void;
};

/** Postgres through the server, with Ably to say when to look. */
export function createMemberBackend({ viewerId, send, edit, remove, onSignedOut }: Options): Backend {
  async function request(path: string, init?: RequestInit) {
    const response = await fetch(path, { ...init, headers: { "x-viewer": viewerId } });
    if (response.status === 401) {
      onSignedOut();
      throw new SignedOut();
    }
    if (response.status === 404) throw new NoAccess();
    if (!response.ok) throw new Error(`${path} answered ${response.status}`);
    return response;
  }
  const get = async (path: string) => (await request(path)).json();
  const pathOf = (channelId: string) => `/api/channels/${encodeURIComponent(channelId)}`;

  function rowOf(result: SendResult): Row {
    if (result.status === "sent") return result.row;
    if (result.status === "signed-out") onSignedOut();
    throw new Error("Not saved");
  }

  return {
    viewerId,
    fetchMessages: (channelId, after) => get(`${pathOf(channelId)}/messages${after === null ? "" : `?after=${after}`}`),
    fetchOlder: (channelId, before, from) =>
      get(`${pathOf(channelId)}/messages?before=${before}${from === null ? "" : `&from=${from}`}`),
    fetchUnread: () => get("/api/unread"),
    async markRead(channelId, seq) {
      // Reading the last message and closing the tab still counts.
      await request(`${pathOf(channelId)}/read`, { method: "POST", body: JSON.stringify({ seq }), keepalive: true });
    },
    send: async (message) => rowOf(await send(viewerId, message)),
    edit: async (message) => rowOf(await edit(viewerId, message)),
    remove: async (message) => rowOf(await remove(viewerId, message)),
    ...createLive(viewerId, { getToken: () => get("/api/ably/token") }),
  };
}
