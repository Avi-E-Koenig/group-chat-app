/** Hints. Only the server may publish here. */
export const hintsChannel = (conversationId: string) => `ch:${conversationId}`;
/** Typing. Members publish here themselves. */
export const liveChannel = (conversationId: string) => `ch:${conversationId}:live`;
/** Who is around. Members enter all of their clubs, and publish nothing. */
export const clubChannel = (clubId: string) => `club:${clubId}`;
/** Events meant for one person. */
export const userChannel = (userId: string) => `user:${userId}`;

type Operation = "subscribe" | "publish" | "presence";

/** Everything a member's token allows, spelled out channel by channel: no wildcards. */
export function capabilityFor(
  userId: string,
  conversationIds: readonly string[],
  clubIds: readonly string[],
): Record<string, Operation[]> {
  // In a capability, "*" means every channel.
  for (const id of [userId, ...conversationIds, ...clubIds])
    if (!/^[\w-]+$/.test(id)) throw new Error("Not a channel id");
  return Object.fromEntries<Operation[]>([
    [userChannel(userId), ["subscribe"]],
    ...clubIds.map((id): [string, Operation[]] => [clubChannel(id), ["subscribe", "presence"]]),
    ...conversationIds.flatMap((id): [string, Operation[]][] => [
      [hintsChannel(id), ["subscribe"]],
      // Presence is for tabs still open from before it moved to the clubs. The next release can drop it.
      [liveChannel(id), ["subscribe", "publish", "presence"]],
    ]),
  ]);
}
