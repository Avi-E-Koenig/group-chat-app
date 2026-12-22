import { createClient, type PresenceMessage } from "@ably/pubsub-device";
import { hintsChannel, liveChannel } from "../../realtime/contracts/channels.ts";
import { parseHint } from "../../realtime/contracts/hint.ts";
import type { Backend, BackendEvent, Connection } from "../chat-source.ts";

type Options = Exclude<Parameters<typeof createClient>[0], string>;
type Token = Parameters<Parameters<NonNullable<Options["authCallback"]>>[1]>[1];

/** How long the connection outlives the last open channel, so switching channels doesn't reconnect. */
const LINGER_MS = 5000;

/** The browser's side of Ably. It turns whatever happens there into the few events the chat store knows. */
export function createLive(
  viewerId: string,
  { getToken }: { getToken: () => Promise<Token> },
): Pick<Backend, "connect" | "sendTyping"> {
  let client: ReturnType<typeof createClient> | undefined;
  let openChannels = 0;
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

  return {
    connect(channelId, listen: (event: BackendEvent) => void) {
      const ably = getClient();
      openChannels++;
      clearTimeout(closing);
      ably.connection.connect();
      const hints = ably.channels.get(hintsChannel(channelId));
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

      // Every attach, not only the first: hints may have been missed in between. "failed" means access was lost,
      // and "update" that Ably couldn't replay what we missed.
      const resync = () => listen({ type: "resync" });
      hints.on(["attached", "update", "failed"], resync);
      const onHint = ({ data }: { data?: unknown }) => {
        const hint = parseHint(data);
        if (hint?.channelId === channelId) listen({ type: "hint", seq: hint.seq });
      };
      hints.subscribe(onHint).catch(ignore);

      // The name on a message or presence comes from Ably, which checked it against the token.
      const onTyping = ({ clientId }: { clientId?: string }) => {
        if (clientId) listen({ type: "typing", userId: clientId });
      };
      live.subscribe("typing", onTyping).catch(ignore);
      const onPresence = async () => {
        const present = await live.presence.get().catch((): PresenceMessage[] => []);
        const newestFirst = present.toSorted((a, b) => (b.timestamp ?? 0) - (a.timestamp ?? 0));
        listen({ type: "online", ids: [...new Set(newestFirst.map(({ clientId }) => clientId))] });
      };
      live.presence.subscribe(onPresence).catch(ignore);
      live.presence.enter().catch(ignore);

      const wake = () => {
        onConnection();
        ably.connection.connect();
        resync();
      };
      const onVisible = () => document.visibilityState === "visible" && wake();
      document.addEventListener("visibilitychange", onVisible);
      window.addEventListener("online", wake);
      window.addEventListener("offline", onConnection);

      return () => {
        document.removeEventListener("visibilitychange", onVisible);
        window.removeEventListener("online", wake);
        window.removeEventListener("offline", onConnection);
        ably.connection.off(onConnection);
        hints.off(resync);
        hints.unsubscribe(onHint);
        live.unsubscribe("typing", onTyping);
        live.presence.unsubscribe(onPresence);
        // Detaching also takes them out of the presence list.
        hints.detach().catch(ignore);
        live.detach().catch(ignore);
        if (--openChannels === 0) closing = setTimeout(() => ably.close(), LINGER_MS);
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
