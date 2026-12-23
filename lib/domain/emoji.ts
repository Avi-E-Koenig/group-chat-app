import groups from "./emoji.json" with { type: "json" };

export type Emoji = { emoji: string; name: string; tags: string };
export type EmojiGroup = { name: string; emoji: Emoji[] };

/** Made by `scripts/emoji.mjs`. It's large, so the browser only loads this module when it needs it. */
export const EMOJI_GROUPS: EmojiGroup[] = groups.map(({ name, emoji }) => ({
  name,
  emoji: emoji.map(([character, label, tags]) => ({ emoji: character!, name: label!, tags: tags! })),
}));

const names = new Map(EMOJI_GROUPS.flatMap(({ emoji }) => emoji.map((item) => [item.emoji, item.name])));

export const emojiName = (emoji: string): string | undefined => names.get(emoji);
export const isEmoji = (text: string): boolean => names.has(text);

/** Every word has to start a word of the name or the tags. Matches in the name come first. */
export function searchEmoji(query: string): Emoji[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const matches = (text: string) => words.every((word) => ` ${text.toLowerCase()}`.includes(` ${word}`));
  const all = EMOJI_GROUPS.flatMap(({ emoji }) => emoji);
  const byName = all.filter(({ name }) => matches(name));
  return [...byName, ...all.filter((item) => !byName.includes(item) && matches(`${item.name} ${item.tags}`))];
}
