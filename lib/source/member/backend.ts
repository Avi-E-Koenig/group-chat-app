import type { Row } from "../../domain/chat.ts";
import { type Backend, NoAccess } from "../chat-source.ts";
import { createLive, SignedOut } from "./live.ts";

export type SendResult = { status: "sent"; row: Row } | { status: "signed-out" } | { status: "refused" };

type Options = {
  viewerId: string;
  send: (viewerId: string, message: Parameters<Backend["send"]>[0]) => Promise<SendResult>;
  /** Nobody is signed in any more, or someone else is. */
  onSignedOut: () => void;
};

/** Postgres through the server, with Ably to say when to look. */
export function createMemberBackend({ viewerId, send, onSignedOut }: Options): Backend {
  async function get(path: string) {
    const response = await fetch(path, { headers: { "x-viewer": viewerId } });
    if (response.status === 401) {
      onSignedOut();
      throw new SignedOut();
    }
    if (response.status === 404) throw new NoAccess();
    if (!response.ok) throw new Error(`${path} answered ${response.status}`);
    return response.json();
  }

  return {
    viewerId,
    fetchMessages: (channelId, after) =>
      get(`/api/channels/${encodeURIComponent(channelId)}/messages${after === null ? "" : `?after=${after}`}`),
    fetchOlder: (channelId, before) => get(`/api/channels/${encodeURIComponent(channelId)}/messages?before=${before}`),
    async send(message) {
      const result = await send(viewerId, message);
      if (result.status === "sent") return result.row;
      if (result.status === "signed-out") onSignedOut();
      throw new Error("Not sent");
    },
    ...createLive(viewerId, { getToken: () => get("/api/ably/token") }),
  };
}
