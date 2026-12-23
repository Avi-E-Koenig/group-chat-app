import { createClient, type PresenceMessage, type RealtimeChannel } from "@ably/pubsub-device";
import { hintsChannel, liveChannel, userChannel } from "../../realtime/contracts/channels.ts";
import { type Hint, parseHint, parseReadNotice } from "../../realtime/contracts/hint.ts";
import type { Backend, BackendEvent, Connection, WatchEvent } from "../chat-source.ts";

type Options = Exclude<Parameters<typeof createClient>[0], string>;
type Token = Parameters<Parameters<NonNullable<Options["authCallback"]>>[1]>[1];

/** How long the connection outlives its last user, so moving around in the app doesn't reconnect. */
const LINGER_MS = 5000;

/** The browser's side of Ably. It turns whatever happens there into the few events the chat store knows. */
export function createLive(
  viewerId: string,
  { getToken }: { getToken: () => Promise<Token> },
): Pick<Backend, "connect" | "sendTyping" | "watch"> {
  let client: ReturnType<typeof createClient> | undefined;
  let users = 0;
  let closing: ReturnType<typeof setTimeout> | undefined;

  function getClient() {
    if (client) return client;
    client = createClient({
      clientId: viewerId,
      // Signing out on another device drops this connection too. The default of 15 s would leave a long gap.
      disconnectedRetryTimeout: 2000,
      echoMessages: false,
      authCallback: (_params, done) => {
        getToken().then(
          (token) => done(null, token),
          // 403 tells Ably to give up instead of asking again. Anything else is retried.
          (error: unknown) =>
            done(
              error instanceof SignedOut
                ? { name: "SignedOut", message: "Signed out", code: 40300, statusCode: 403 }
                : String(error),
              null,
            ),
        );
      },
    });
    return client;
  }

  let renewing: Promise<unknown> | undefined;
  let nextRenewal: Promise<unknown> | undefined;
  /** A token asked for from now on, shared by every channel that waits. One already on its way may be too old. */
  function renew(ably: ReturnType<typeof createClient>): Promise<unknown> {
    if (!renewing) return (renewing = ably.auth.authorize().finally(() => (renewing = undefined)));
    return (nextRenewal ??= renewing.catch(ignore).then(() => {
      nextRenewal = undefined;
      return renew(ably);
    }));
  }

  /**
   * Ably refuses a channel that they joined after their token was made. A new token has it, unless they really aren't
   * in it, so this tries once, and once more whenever they come back. `onBack` runs when it worked.
   *
   * `subscribe` runs once. While the channel is refused, which another listener may have found out first, Ably would
   * drop the subscription without keeping it, so then it waits until the channel is attaching again.
   */
  function join(
    ably: ReturnType<typeof createClient>,
    channel: RealtimeChannel,
    subscribe: () => void,
    onBack = () => {},
  ) {
    let subscribed = false;
    const onState = () => {
      if (subscribed || channel.state === "failed") return;
      subscribed = true;
      subscribe();
    };
    channel.on(onState);
    onState();
    let tried = false;
    let stopped = false;
    async function retry() {
      if (tried) return;
      tried = true;
      await renew(ably);
      if (stopped) return;
      await channel.attach();
      if (!stopped) onBack();
    }
    const onFailed = () => void retry().catch(ignore);
    channel.on("failed", onFailed);
    if (!subscribed) onFailed();
    const stopWaking = onWake(() => {
      tried = false;
      if (channel.state === "failed") onFailed();
    });
    return () => {
      stopped = true;
      stopWaking();
      channel.off(onFailed);
      channel.off(onState);
    };
  }

  /** Connects, until `release`. */
  function hold() {
    const ably = getClient();
    users++;
    clearTimeout(closing);
    ably.connection.connect();
    return {
      ably,
      release() {
        if (--users === 0) closing = setTimeout(() => ably.close(), LINGER_MS);
      },
    };
  }

  /** The open channel and the unread counts listen to the same hints, so the last one to stop detaches. */
  const hintUsers = new Map<string, number>();
  function onHints(channelId: string, { onHint, onGap }: { onHint: (hint: Hint) => void; onGap: () => void }) {
    const ably = getClient();
    const hints = ably.channels.get(hintsChannel(channelId));
    hintUsers.set(channelId, (hintUsers.get(channelId) ?? 0) + 1);
    // Every attach, not only the first: hints may have been missed in between. "failed" means access was lost,
    // and "update" that Ably couldn't replay what we missed.
    hints.on(["attached", "update", "failed"], onGap);
    const onMessage = ({ data }: { data?: unknown }) => {
      const hint = parseHint(data);
      if (hint?.channelId === channelId) onHint(hint);
    };
    const stopTrying = join(ably, hints, () => void hints.subscribe(onMessage).catch(ignore));
    return () => {
      stopTrying();
      hints.off(onGap);
      hints.unsubscribe(onMessage);
      const left = hintUsers.get(channelId)! - 1;
      hintUsers.set(channelId, left);
      if (left > 0) return;
      hintUsers.delete(channelId);
      hints.detach().catch(ignore);
    };
  }

  /** Back on this tab or window, or back online: a good moment to look again. */
  function onWake(wake: () => void) {
    const onVisible = () => document.visibilityState === "visible" && wake();
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("online", wake);
    window.addEventListener("focus", wake);
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("online", wake);
      window.removeEventListener("focus", wake);
    };
  }

  return {
    connect(channelId, listen: (event: BackendEvent) => void) {
      const { ably, release } = hold();
      const live = ably.channels.get(liveChannel(channelId));

      let shown: Connection = "connected";
      const onConnection = () => {
        const { state } = ably.connection;
        if (!navigator.onLine) shown = "offline";
        else if (state === "connected") shown = "connected";
        // Connecting for the first time is nothing to report.
        else if (["disconnected", "suspended", "failed"].includes(state) || shown !== "connected")
          shown = "reconnecting";
        listen({ type: "connection", state: shown });
      };
      // Now as well, because it may have changed while no channel was open.
      onConnection();
      ably.connection.on(onConnection);

      const resync = () => listen({ type: "resync" });
      const stopHints = onHints(channelId, {
        onHint(hint) {
          // Meet-ups come with the clubs, which `watch` looks after.
          if (hint.type !== "meetup") listen({ type: hint.type === "changed" ? "change" : "hint", seq: hint.seq });
        },
        onGap: resync,
      });

      // The name on a message or presence comes from Ably, which checked it against the token.
      const onTyping = ({ clientId }: { clientId?: string }) => {
        if (clientId) listen({ type: "typing", userId: clientId });
      };
      const onPresence = async () => {
        const present = await live.presence.get().catch((): PresenceMessage[] => []);
        const newestFirst = present.toSorted((a, b) => (b.timestamp ?? 0) - (a.timestamp ?? 0));
        listen({ type: "online", ids: [...new Set(newestFirst.map(({ clientId }) => clientId))] });
      };
      const enter = () => void live.presence.enter().catch(ignore);
      const listenLive = () => {
        live.subscribe("typing", onTyping).catch(ignore);
        live.presence.subscribe(onPresence).catch(ignore);
      };
      const stopTrying = join(ably, live, listenLive, enter);
      enter();

      const stopWaking = onWake(() => {
        onConnection();
        ably.connection.connect();
        resync();
      });
      window.addEventListener("offline", onConnection);

      return () => {
        stopWaking();
        stopTrying();
        window.removeEventListener("offline", onConnection);
        ably.connection.off(onConnection);
        stopHints();
        live.unsubscribe("typing", onTyping);
        live.presence.unsubscribe(onPresence);
        // Detaching also takes them out of the presence list.
        live.detach().catch(ignore);
        release();
      };
    },

    watch(listen: (event: WatchEvent) => void) {
      const { ably, release } = hold();
      const followed = new Map<string, () => void>();
      const changed = () => listen({ type: "changed" });

      const own = ably.channels.get(userChannel(viewerId));
      // As with hints: something may have been missed before this.
      const clubsChanged = () => listen({ type: "clubs" });
      own.on(["attached", "update"], clubsChanged);
      own.subscribe("clubs", clubsChanged).catch(ignore);
      const onRead = ({ data }: { data?: unknown }) => {
        const notice = parseReadNotice(data);
        if (notice) listen(notice);
      };
      own.subscribe("read", onRead).catch(ignore);
      const stopWaking = onWake(clubsChanged);

      function follow(channelIds: string[]) {
        for (const [id, stop] of followed) {
          if (channelIds.includes(id)) continue;
          stop();
          followed.delete(id);
        }
        for (const id of channelIds) {
          if (followed.has(id)) continue;
          const onHint = ({ type }: Hint) => (type === "meetup" ? listen({ type: "meetup" }) : changed());
          // A meet-up may have been missed as well as a message.
          followed.set(id, onHints(id, { onHint, onGap: clubsChanged }));
        }
      }

      return {
        follow,
        stop() {
          follow([]);
          stopWaking();
          own.off(clubsChanged);
          own.unsubscribe("clubs", clubsChanged);
          own.unsubscribe("read", onRead);
          own.detach().catch(ignore);
          release();
        },
      };
    },

    sendTyping(channelId) {
      client?.channels.get(liveChannel(channelId)).publish("typing", null).catch(ignore);
    },
  };
}

export class SignedOut extends Error {}

/** Live events are a bonus: whatever they miss, the next look at the server finds. */
const ignore = () => {};
