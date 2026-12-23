/** One emoji on a message, with everyone who chose it, the earliest first. */
export type Reaction = { emoji: string; by: string[] };

/** Offered without opening the picker. Their names are here because the full list only loads with the picker. */
export const QUICK_REACTIONS = [
  { emoji: "👍", name: "thumbs up" },
  { emoji: "😂", name: "face with tears of joy" },
  { emoji: "❤️", name: "red heart" },
  { emoji: "🙌", name: "raising hands" },
  { emoji: "🔥", name: "fire" },
];

/** How many different emoji a message can have. The database keeps to it too. */
export const MAX_EMOJI = 20;

export const hasReacted = (reactions: readonly Reaction[], emoji: string, personId: string): boolean =>
  reactions.some((reaction) => reaction.emoji === emoji && reaction.by.includes(personId));

/** Whether there is room for this emoji. One more person can always join in with one that is there. */
export const canReact = (reactions: readonly Reaction[], emoji: string): boolean =>
  reactions.length < MAX_EMOJI || reactions.some((reaction) => reaction.emoji === emoji);

/** With one person's reaction on or off. Saying it twice changes nothing. */
export function setReaction(reactions: readonly Reaction[], emoji: string, personId: string, on: boolean): Reaction[] {
  if (!on) {
    return reactions
      .map((item) => (item.emoji === emoji ? { emoji, by: item.by.filter((id) => id !== personId) } : item))
      .filter(({ by }) => by.length > 0);
  }
  if (hasReacted(reactions, emoji, personId) || !canReact(reactions, emoji)) return [...reactions];
  const isNew = !reactions.some((item) => item.emoji === emoji);
  return isNew
    ? [...reactions, { emoji, by: [personId] }]
    : reactions.map((item) => (item.emoji === emoji ? { emoji, by: [...item.by, personId] } : item));
}
