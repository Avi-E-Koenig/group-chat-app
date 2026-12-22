import type { Row } from "../domain/chat.ts";
import {
  type ChannelEvent,
  type ChannelState,
  hasOlder,
  nextFetch,
  openChannel,
  reduceChannel,
} from "../realtime/reconcile/channel.ts";

/** "offline" is this device having no network at all; "reconnecting" is only the live connection being down. */
export type Connection = "connected" | "reconnecting" | "offline";

/** What happens in a channel while it is open. Content never arrives this way: a hint only says "look again". */
export type BackendEvent =
  | { type: "hint"; seq: number }
  /** Something may have been missed: just attached, reconnected, or back in view. */
  | { type: "resync" }
  | { type: "connection"; state: Connection }
  | { type: "online"; ids: string[] }
  | { type: "typing"; userId: string; seconds?: number };

/** The part that differs: the server and Ably for members, a store in the browser for guests. */
export type Backend = {
  viewerId: string;
  /** `after: null` is the newest page. Throws `NoAccess` when the viewer isn't in the channel. */
  fetchMessages: (channelId: string, after: number | null) => Promise<{ rows: Row[]; latestSeq: number }>;
  /** The page just before a seq. Throws `NoAccess` too. */
  fetchOlder: (channelId: string, before: number) => Promise<{ rows: Row[] }>;
  /** Must store a `clientMsgId` once, however often it is sent. */
  send: (message: { channelId: string; clientMsgId: string; body: string }) => Promise<Row>;
  connect: (channelId: string, listen: (event: BackendEvent) => void) => () => void;
  sendTyping: (channelId: string) => void;
};

export class NoAccess extends Error {}

export type ViewMessage = {
  /** Stays the same from "Sending…" to sent, so the row isn't replaced on screen. */
  key: string;
  authorId: string;
  body: string;
  createdAt: string;
  state: "sent" | "sending" | "failed";
};

export type ChannelView = {
  status: "loading" | "ready" | "no-access";
  /** Stored messages in order, then your own that are still on their way. */
  messages: ViewMessage[];
  /** Whether the channel goes back further than `messages`. */
  older: "none" | "more" | "loading" | "failed";
  connection: Connection;
  online: string[];
  typing: string[];
};

export type OpenedChannel = {
  getView: () => ChannelView;
  /** Connects with the first listener and disconnects after the last. */
  subscribe: (listener: () => void) => () => void;
  loadOlder: () => void;
  send: (body: string) => void;
  retry: (key: string) => void;
  discard: (key: string) => void;
  /** Call on every keystroke; it tells the others at most every two seconds. */
  typed: () => void;
};

/** The one interface the screens talk to, for members and guests alike. */
export type ChatSource = { viewerId: string; channel: (channelId: string) => OpenedChannel };

const TYPING_SECONDS = 4;
const TYPING_EVERY_MS = 2000;
const RETRY_MS = [1000, 2000, 5000, 10_000, 30_000];

export function createChatSource(backend: Backend): ChatSource {
  const channels = new Map<string, OpenedChannel>();
  return {
    viewerId: backend.viewerId,
    channel(channelId) {
      let channel = channels.get(channelId);
      if (!channel) channels.set(channelId, (channel = openChannelView(backend, channelId)));
      return channel;
    },
  };
}

function openChannelView(backend: Backend, channelId: string): OpenedChannel {
  let state: ChannelState<Row> = openChannel();
  let noAccess = false;
  let connection: Connection = "connected";
  let older: "idle" | "loading" | "failed" = "idle";
  let online: string[] = [];
  let pending: ViewMessage[] = [];
  let failures = 0;
  /** Changes when the channel closes, so an answer from an earlier visit is ignored. */
  let visit = 0;
  let lastTyped = -Infinity;
  let disconnect: (() => void) | null = null;
  let retryTimer: ReturnType<typeof setTimeout> | undefined;
  const typing = new Map<string, ReturnType<typeof setTimeout>>();
  const listeners = new Set<() => void>();
  let view = buildView();

  function buildView(): ChannelView {
    const mine = (row: Row) => (row.authorId === backend.viewerId ? row.clientMsgId : undefined);
    const stored = new Set(state.messages.map(mine));
    return {
      status: noAccess ? "no-access" : state.cursor === null ? "loading" : "ready",
      messages: [
        ...state.messages.map((row): ViewMessage => ({
          key: mine(row) ?? row.id,
          authorId: row.authorId,
          body: row.body,
          createdAt: row.createdAt,
          state: "sent",
        })),
        // The hint can bring your message back before the send itself has answered.
        ...pending.filter(({ key }) => !stored.has(key)),
      ],
      older: !hasOlder(state) ? "none" : older === "idle" ? "more" : older,
      connection,
      online,
      typing: [...typing.keys()],
    };
  }

  function changed() {
    view = buildView();
    for (const listener of listeners) listener();
  }

  function apply(event: ChannelEvent<Row>) {
    state = reduceChannel(state, event);
    void fetchIfNeeded();
    changed();
  }

  async function fetchIfNeeded() {
    const wanted = nextFetch(state);
    if (!wanted || !disconnect || noAccess || retryTimer !== undefined) return;
    state = reduceChannel(state, { type: "requested" });
    const asked = visit;
    try {
      const page = await backend.fetchMessages(channelId, wanted.after);
      if (asked !== visit) return;
      failures = 0;
      for (const { authorId } of page.rows) stopTyping(authorId);
      apply({ type: "received", ...page });
    } catch (error) {
      if (asked !== visit) return;
      // `stale` means we were told to look again after asking, so a refusal may be out of date.
      const refused = error instanceof NoAccess && !state.stale;
      if (refused) return loseAccess();
      state = reduceChannel(state, { type: "failed" });
      if (error instanceof NoAccess) return void fetchIfNeeded();
      retryTimer = setTimeout(retryNow, RETRY_MS[Math.min(failures++, RETRY_MS.length - 1)]);
      changed();
    }
  }

  async function loadOlder() {
    if (older === "loading" || noAccess || !disconnect || !hasOlder(state)) return;
    const before = state.start!;
    const asked = visit;
    older = "loading";
    changed();
    try {
      const { rows } = await backend.fetchOlder(channelId, before);
      if (asked !== visit || noAccess) return;
      older = "idle";
      apply({ type: "older", before, rows });
    } catch (error) {
      if (asked !== visit || noAccess) return;
      older = "failed";
      changed();
      // The ordinary fetch decides whether access is really gone.
      if (error instanceof NoAccess) hear({ type: "resync" });
    }
  }

  /** Everything goes, not only the stored messages: none of it is theirs to see any more. */
  function loseAccess() {
    noAccess = true;
    state = openChannel();
    older = "idle";
    pending = [];
    online = [];
    for (const userId of [...typing.keys()]) stopTyping(userId);
    changed();
  }

  function retryNow() {
    clearTimeout(retryTimer);
    retryTimer = undefined;
    void fetchIfNeeded();
  }

  function stopTyping(userId: string) {
    clearTimeout(typing.get(userId));
    typing.delete(userId);
  }

  function hear(event: BackendEvent) {
    // Until we know access is back, nothing that happens in there is theirs to see.
    if (noAccess && event.type !== "resync" && event.type !== "connection") return;
    switch (event.type) {
      case "hint":
        return apply({ type: "hinted", seq: event.seq });
      case "resync":
        // Access may have come back, and there's no reason to sit out the rest of a backoff.
        noAccess = false;
        state = reduceChannel(state, { type: "resync" });
        retryNow();
        return changed();
      case "connection":
        connection = event.state;
        return changed();
      case "online":
        online = event.ids;
        return changed();
      case "typing":
        if (event.userId === backend.viewerId) return;
        clearTimeout(typing.get(event.userId));
        typing.set(
          event.userId,
          setTimeout(
            () => {
              typing.delete(event.userId);
              changed();
            },
            (event.seconds ?? TYPING_SECONDS) * 1000,
          ),
        );
        return changed();
    }
  }

  async function deliver(message: ViewMessage) {
    const update = (state: ViewMessage["state"]) => {
      pending = pending.map((item) => (item.key === message.key ? { ...item, state } : item));
      changed();
    };
    update("sending");
    const sentDuring = visit;
    try {
      const row = await backend.send({ channelId, clientMsgId: message.key, body: message.body });
      // Gone from the list if access was lost meanwhile. Then the answer mustn't bring it back.
      if (!pending.some(({ key }) => key === message.key)) return;
      pending = pending.filter(({ key }) => key !== message.key);
      // After closing, the next visit loads it with everything else, once access is confirmed.
      if (sentDuring !== visit) return changed();
      apply({ type: "sent", row: { ...row, clientMsgId: message.key } });
    } catch {
      update("failed");
    }
  }

  return {
    getView: () => view,

    subscribe(listener) {
      listeners.add(listener);
      if (!disconnect) {
        // Set before connecting: a backend may report straight away.
        disconnect = () => {};
        const opened = visit;
        disconnect = backend.connect(channelId, (event) => opened === visit && hear(event));
        hear({ type: "resync" });
      }
      return () => {
        listeners.delete(listener);
        if (listeners.size > 0 || !disconnect) return;
        disconnect();
        disconnect = null;
        clearTimeout(retryTimer);
        retryTimer = undefined;
        for (const userId of [...typing.keys()]) stopTyping(userId);
        // Start fresh next time: access may be gone by then, and old messages would show until we knew.
        visit++;
        state = openChannel();
        older = "idle";
        online = [];
        view = buildView();
      };
    },

    loadOlder: () => void loadOlder(),

    send(text) {
      const body = text.trim();
      if (!body) return;
      const message: ViewMessage = {
        key: crypto.randomUUID(),
        authorId: backend.viewerId,
        body,
        createdAt: new Date().toISOString(),
        state: "sending",
      };
      pending = [...pending, message];
      lastTyped = -Infinity;
      void deliver(message);
    },

    retry(key) {
      const message = pending.find((item) => item.key === key);
      if (message?.state === "failed") void deliver(message);
    },

    discard(key) {
      pending = pending.filter((item) => item.key !== key || item.state !== "failed");
      changed();
    },

    typed() {
      if (Date.now() - lastTyped < TYPING_EVERY_MS) return;
      lastTyped = Date.now();
      backend.sendTyping(channelId);
    },
  };
}
