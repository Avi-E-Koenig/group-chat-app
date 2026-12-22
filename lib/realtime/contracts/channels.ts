/** Hints. Only the server may publish here. */
export const hintsChannel = (conversationId: string) => `ch:${conversationId}`;
/** Typing and presence. Members publish here themselves. */
export const liveChannel = (conversationId: string) => `ch:${conversationId}:live`;
/** Events meant for one person. */
export const userChannel = (userId: string) => `user:${userId}`;

type Operation = "subscribe" | "publish" | "presence";

/** Everything a member's token allows, spelled out channel by channel: no wildcards. */
export function capabilityFor(userId: string, conversationIds: readonly string[]): Record<string, Operation[]> {
  // In a capability, "*" means every channel.
  for (const id of [userId, ...conversationIds]) if (!/^[\w-]+$/.test(id)) throw new Error("Not a channel id");
  return Object.fromEntries<Operation[]>([
    [userChannel(userId), ["subscribe"]],
    ...conversationIds.flatMap((id): [string, Operation[]][] => [
      [hintsChannel(id), ["subscribe"]],
      [liveChannel(id), ["subscribe", "publish", "presence"]],
    ]),
  ]);
}
