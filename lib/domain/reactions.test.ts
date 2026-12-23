import { expect, it } from "vitest";
import clubs from "../../data/sample-clubs.json" with { type: "json" };
import { emojiName, isEmoji, searchEmoji } from "./emoji.ts";
import { canReact, MAX_EMOJI, QUICK_REACTIONS, type Reaction, setReaction } from "./reactions.ts";

it("adds and removes one person, and saying it twice changes nothing", () => {
  const one = setReaction([], "🔥", "ann", true);
  const two = setReaction(setReaction(one, "🔥", "ben", true), "👍", "ben", true);
  expect(two).toEqual([
    { emoji: "🔥", by: ["ann", "ben"] },
    { emoji: "👍", by: ["ben"] },
  ]);
  expect(setReaction(two, "🔥", "ben", true)).toEqual(two);
  expect(setReaction(two, "👍", "ben", false)).toEqual([{ emoji: "🔥", by: ["ann", "ben"] }]);
  expect(setReaction(one, "👍", "ann", false)).toEqual(one);
});

it("has room for a limited number of different emoji, and for anyone to join in with those", () => {
  const full: Reaction[] = Array.from({ length: MAX_EMOJI }, (_, i) => ({ emoji: String(i), by: ["ann"] }));
  expect([canReact(full, "0"), canReact(full, "new")]).toEqual([true, false]);
  expect(setReaction(full, "new", "ben", true)).toEqual(full);
  expect(setReaction(full, "0", "ben", true)[0]!.by).toEqual(["ann", "ben"]);
});

it("knows the quick reactions and the sample ones by the names it shows", () => {
  for (const { emoji, name } of QUICK_REACTIONS) expect(emojiName(emoji)).toBe(name);
  const used = clubs.messages.flatMap((message) => ("reactions" in message ? message.reactions : []) ?? []);
  expect(used.length).toBeGreaterThan(20);
  for (const { emoji } of used) expect(isEmoji(emoji), emoji).toBe(true);
  expect(["", "a", "👍👍", "👍🏽"].some(isEmoji)).toBe(false);
});

it("finds emoji by the start of any word, names before tags", () => {
  expect(searchEmoji("thumbs up")[0]!.emoji).toBe("👍");
  expect(searchEmoji("RAIS hand").map(({ emoji }) => emoji)).toContain("🙌");
  expect(searchEmoji("love").map(({ emoji }) => emoji)).toContain("❤️");
  expect(searchEmoji("umbs")).toEqual([]);
});
