import { describe, expect, it } from "vitest";
import { excerpt, fits, MAX_SEARCH, searchWords, wantedIn, withoutOthers } from "./search.ts";

const ann = { id: "ann", name: "Ann Lee", avatarSeed: "ann" };
const people = new Map([["ann", ann]]);
const channels = [{ id: "open", name: "race-day", isPrivate: false }];
const look = (body: string, text: string) => fits(body, wantedIn(searchWords(text), [ann], channels));
const marked = (body: string, text: string, hidden?: string[]) =>
  excerpt(body, searchWords(text), people, channels, hidden)
    .map(({ text, isMatch }) => (isMatch ? `[${text}]` : text))
    .join("");

describe("searchWords", () => {
  it("takes the letters and digits, once each and in lower case", () => {
    expect(searchWords("  Race-day, RACE 10k! ")).toEqual(["race", "day", "10k"]);
    expect(searchWords("?! 🎉")).toEqual([]);
    expect(searchWords("Zoe\u0308")).toEqual(["zo\u00eb"]);
  });

  it("has an end", () => {
    expect(searchWords("a b c d e f g h i j k l")).toHaveLength(10);
    expect(searchWords("x".repeat(MAX_SEARCH * 2))[0]).toHaveLength(64);
  });
});

describe("fits", () => {
  it("wants every word to start one", () => {
    expect(look("Running late, sorry", "sor run")).toBe(true);
    expect(look("Running late, sorry", "run early")).toBe(false);
    expect(look("Running late, sorry", "unning")).toBe(false);
  });

  it("knows mentions by name and not by token", () => {
    expect(look("ask <@ann> in <#open>", "lee race")).toBe(true);
    expect(look("ask <@bob> in <#secret>", "bob")).toBe(false);
    expect(look("ask <@bob> in <#secret>", "secret")).toBe(false);
  });

  it("gives whoever left a direct message no name in it", () => {
    const wanted = wantedIn(["ann"], [ann], channels);
    expect(fits("<@ann>", withoutOthers(wanted, "ben"))).toBe(false);
    expect(fits("<@ann>", withoutOthers(wanted, "ann"))).toBe(true);
    expect(fits("Ann!", withoutOthers(wanted, "ben"))).toBe(true);
  });
});

describe("excerpt", () => {
  it("marks whole words, also in the names that mentions show", () => {
    expect(marked("Running with <@ann> on <#open>", "run ann day")).toBe("[Running] with @[Ann] Lee on #race-[day]");
  });

  it("never shows or marks what they can't see", () => {
    expect(marked("in <#secret>", "secret private", ["secret"])).not.toContain("secret");
  });

  it("starts shortly before the first match and shows that it was cut", () => {
    const text = marked(`${"far away ".repeat(30)}the fleece ${"and more ".repeat(40)}`, "fleece");
    expect(text).toMatch(/^…(far |away )+the \[fleece\] and more .*…$/);
    expect(text.length).toBeLessThan(200);
  });

  it("never cuts an emoji in two", () => {
    for (let lead = 0; lead < 4; lead++) {
      const text = marked(`${"x".repeat(lead)}${"😀".repeat(200)} fleece ${"😀".repeat(200)}`, "fleece");
      expect(text.isWellFormed()).toBe(true);
      expect(text).toContain("[fleece]");
    }
  });
});
