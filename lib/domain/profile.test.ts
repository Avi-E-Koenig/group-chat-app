import { describe, expect, it } from "vitest";
import { drawings, pageOf, parseProfile } from "./profile.ts";

describe("parseProfile", () => {
  it.each([
    [0, false],
    [1, true],
    [60, true],
    [61, false],
  ])("a name of %i characters: %s", (length, ok) => {
    const name = "x".repeat(length);
    expect(parseProfile({ name, avatarSeed: "ann" })).toEqual(ok ? { name, avatarSeed: "ann" } : null);
  });

  it("trims the name, and refuses one of only spaces", () => {
    expect(parseProfile({ name: "  Ann ", avatarSeed: "ann-3" })).toEqual({ name: "Ann", avatarSeed: "ann-3" });
    expect(parseProfile({ name: "   ", avatarSeed: "ann" })).toBeNull();
  });

  it.each(["", "../secret", "a b", "x".repeat(65), 5, undefined])("refuses %j as an avatar", (avatarSeed) =>
    expect(parseProfile({ name: "Ann", avatarSeed })).toBeNull(),
  );
});

describe("drawings", () => {
  it("come twelve at a time, all different, starting with their first one", () => {
    const [first, second] = [Object.keys(drawings("ann", 0)), Object.keys(drawings("ann", 1))];
    expect(first[0]).toBe("ann");
    expect(new Set([...first, ...second]).size).toBe(24);
    expect(drawings("ann", 1)["ann-12"]).toBe("Drawing 13");
  });

  it("are found again by the one that was chosen", () => {
    for (const page of [0, 1, 5]) {
      for (const seed of Object.keys(drawings("ann", page))) expect(pageOf("ann", seed)).toBe(page);
    }
    expect(pageOf("ann", "something-else-30")).toBe(0);
  });
});
