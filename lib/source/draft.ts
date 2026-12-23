import type { Refusal } from "../domain/club.ts";
import type { ClubsStore } from "./clubs.ts";
import type { ViewMessage } from "./chat-source.ts";

export type DraftView = {
  messages: ViewMessage[];
  /** Why the server wouldn't start it. */
  refusal: Refusal | null;
};

/** What they are writing to someone they have no conversation with yet. The first message creates it. */
export type Draft = {
  getView: () => DraftView;
  subscribe: (listener: () => void) => () => void;
  send: (body: string) => void;
  retry: () => void;
  discard: (key: string) => void;
};

export const newMessage = (authorId: string, body: string, parentId?: string): ViewMessage => ({
  key: crypto.randomUUID(),
  authorId,
  body,
  createdAt: new Date().toISOString(),
  state: "sending",
  edited: false,
  deleted: false,
  ...(parentId !== undefined && { parentId }),
});

/** Kept outside the page, so a message that couldn't be sent is still there after looking elsewhere. */
export function createDraft(viewerId: string, clubId: string, personId: string, clubs: ClubsStore) {
  let view: DraftView = { messages: [], refusal: null };
  let busy = false;
  let over = false;
  const listeners = new Set<() => void>();

  function show(messages: ViewMessage[], refusal: Refusal | null = null) {
    view = { messages, refusal };
    for (const listener of listeners) listener();
  }

  /** Only the first one goes this way. The others follow it into the conversation. */
  async function deliver() {
    const first = view.messages[0];
    if (busy || over || !first) return;
    busy = true;
    show(view.messages.map((message) => ({ ...message, state: "sending" })));
    const entry = await clubs.sendDirect(clubId, { personId, clientMsgId: first.key, body: first.body });
    busy = false;
    if (over) return;
    if (entry && "channelId" in entry) {
      // It had arrived earlier, in a conversation that is closed by now.
      show(view.messages.filter(({ key }) => key !== first.key));
      return deliver();
    }
    show(
      view.messages.map((message) => ({ ...message, state: "failed" })),
      entry?.refusal ?? null,
    );
  }

  const draft: Draft = {
    getView: () => view,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    send(text) {
      const body = text.trim();
      if (!body) return;
      show([...view.messages, newMessage(viewerId, body)]);
      void deliver();
    },
    retry: () => void deliver(),
    discard: (key) => show(view.messages.filter((message) => message.key !== key || message.state !== "failed")),
  };

  return {
    clubId,
    personId,
    draft,
    /** The conversation exists, or never will. What is left in here belongs there now. */
    end(): ViewMessage[] {
      over = true;
      const { messages } = view;
      show([]);
      return messages;
    },
  };
}
