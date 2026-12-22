import { createHttpClient } from "@ably/pubsub-server";
import { hintsChannel, userChannel } from "../contracts/channels.ts";
import type { Hint, ReadNotice } from "../contracts/hint.ts";
import type { Mint } from "./token.ts";

/** The server's side of Ably. The key can do everything, so it never leaves here. */
export function createAbly(key: string) {
  // `queryTime` stamps tokens with Ably's clock. With ours running behind, a token issued just after a revocation
  // looks older than it and is revoked too, which cuts the user off for about 20 seconds (found in the spike).
  const client = createHttpClient({ key, queryTime: true, httpRequestTimeout: 4000, httpMaxRetryCount: 1 });
  return {
    mint: ((params) =>
      client.auth.requestToken({ ...params, capability: JSON.stringify(params.capability) })) satisfies Mint<unknown>,

    async revoke(userId: string) {
      const { failureCount } = await client.auth.revokeTokens([{ type: "clientId", value: userId }]);
      if (failureCount > 0) throw new Error("Ably refused the revocation");
    },

    publishHint: (hint: Hint) => client.channels.get(hintsChannel(hint.channelId)).publish("hint", hint),

    publishClubs: (userId: string) => client.channels.get(userChannel(userId)).publish("clubs", null),

    publishRead: (userId: string, notice: ReadNotice) =>
      client.channels.get(userChannel(userId)).publish("read", notice),
  };
}
