import { createHttpClient } from "@ably/pubsub-server";
import { hintsChannel, userChannel } from "../contracts/channels.ts";
import type { Hint, ReadNotice, SettingsNotice, ThreadReadNotice } from "../contracts/hint.ts";
import type { Revoke } from "./revocations.ts";
import type { Mint } from "./token.ts";

/** The server's side of Ably. The key can do everything, so it never leaves here. */
export function createAbly(key: string) {
  // `queryTime` stamps tokens with Ably's clock. With ours running behind, a token issued just after a revocation
  // looks older than it and is revoked too, which cuts the user off for about 20 seconds (found in the spike).
  const client = createHttpClient({ key, queryTime: true, httpRequestTimeout: 4000, httpMaxRetryCount: 1 });
  return {
    mint: ((params) =>
      client.auth.requestToken({ ...params, capability: JSON.stringify(params.capability) })) satisfies Mint<unknown>,

    revoke: (async (userIds) => {
      const targets = userIds.map((value) => ({ type: "clientId", value }));
      const { results } = await client.auth.revokeTokens(targets);
      return userIds.map((userId) => {
        const result = results.find(({ target }) => target === `clientId:${userId}`);
        if (!result) return "Ably didn't answer for this user";
        return "error" in result ? result.error.message : null;
      });
    }) satisfies Revoke,

    publishHint: (hint: Hint) => client.channels.get(hintsChannel(hint.channelId)).publish("hint", hint),

    /** One request for up to 100 people. */
    async publishClubs(userIds: string[]) {
      for (let from = 0; from < userIds.length; from += 100) {
        const channels = userIds.slice(from, from + 100).map(userChannel);
        await client.batchPublish({ channels, messages: [{ name: "clubs" }] });
      }
    },

    publishRead: (userId: string, notice: ReadNotice) =>
      client.channels.get(userChannel(userId)).publish("read", notice),

    publishThreadRead: (userId: string, notice: ThreadReadNotice) =>
      client.channels.get(userChannel(userId)).publish("thread-read", notice),

    publishSettings: (userId: string, notice: SettingsNotice) =>
      client.channels.get(userChannel(userId)).publish("settings", notice),
  };
}
