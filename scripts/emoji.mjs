// Writes the emoji that can be used as reactions, with what the picker searches by. Run it after updating emojibase-data.
// Usage: node scripts/emoji.mjs
import { writeFileSync } from "node:fs";
import data from "emojibase-data/en/data.json" with { type: "json" };

/** Newer ones are still missing on many phones. */
const NEWEST = 15.1;
const GROUPS = {
  0: "Smileys",
  1: "People",
  3: "Animals and nature",
  4: "Food and drink",
  5: "Travel and places",
  6: "Activities",
  7: "Objects",
  8: "Symbols",
  9: "Flags",
};

const groups = Object.entries(GROUPS).map(([group, name]) => ({
  name,
  emoji: data
    .filter((item) => item.group === Number(group) && item.version <= NEWEST)
    .toSorted((a, b) => a.order - b.order)
    .map(({ emoji, label, tags = [] }) => [emoji, label, tags.filter((tag) => !label.includes(tag)).join(" ")]),
}));
writeFileSync(new URL("../lib/domain/emoji.json", import.meta.url), `${JSON.stringify(groups)}\n`);
