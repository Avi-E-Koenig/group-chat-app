import { describe, expect, it } from "vitest";
import type { Club } from "./chat.ts";
import { findTargets, jumpTargets, suggestTargets } from "./jump.ts";

const channel = (id: string, isPrivate = false) => ({
  ...{ id, name: id, isPrivate, topic: "", isMain: false, createdBy: null, memberIds: [] },
});
const club = (id: string, name: string, more: Partial<Club>): Club => ({
  ...{ id, name, description: "", crest: "run", colorPair: "towpath", role: "member", ownerId: null, adminIds: [] },
  ...{ memberIds: [], channels: [], unjoined: [], directMessages: [] },
  ...more,
});
const people = [
  { id: "ann", name: "Ann Example", avatarSeed: "a" },
  { id: "zoe", name: "Zoë Rae", avatarSeed: "z" },
];
const clubs = [
  club("run", "Lockside Runners", {
    memberIds: ["ann", "zoe"],
    channels: [channel("race-day"), channel("the-race"), channel("board", true), { id: "hidden", isPrivate: true }],
    unjoined: [{ id: "routes", name: "routes", topic: "", isPrivate: false, members: 3 }],
    directMessages: [
      { id: "dm", personId: "zoe" },
      { id: "old", personId: null },
    ],
  }),
  club("film", "Back Row", { memberIds: ["ann", "zoe"], channels: [channel("race-films")] }),
];
const targets = jumpTargets(clubs, people, "ann", "run");
const find = (search: string, from = targets) => findTargets(from, search).map(({ path }) => path);

describe("jumping", () => {
  it("knows nothing of a private channel they aren't in, nor of themselves", () => {
    expect(JSON.stringify(targets.map(({ path, name }) => [path, name]))).not.toMatch(/hidden|Ann/);
    expect(find("board")).toEqual(["run/board"]);
  });

  it("matches the start of any word, without accents, and the club's name along with it", () => {
    expect(find("zoe")).toEqual(["run/dm", "film/@zoe"]);
    expect(find("RAE")).toEqual(["run/dm", "film/@zoe"]);
    expect(find("ace")).toEqual([]);
    expect(find("race back")).toEqual(["film/race-films"]);
    expect(find("lock")).toEqual(["run"]);
    expect(find(" - ")).toEqual([]);
  });

  it("puts the club they are in first, and in it the names that start that way", () => {
    expect(find("race")).toEqual(["run/race-day", "run/the-race", "film/race-films"]);
    expect(find("race", jumpTargets(clubs, people, "ann", "film"))[0]).toBe("film/race-films");
  });

  it("says which channels have to be joined first", () => {
    expect(findTargets(targets, "rout")).toMatchObject([{ kind: "join", id: "routes" }]);
  });

  it("starts with what is unread, the loudest first, then where they were", () => {
    const one = { count: 1, mentions: 0 };
    const unread = new Map([
      ["race-day", one],
      ["the-race", { count: 2, mentions: 1 }],
      ["dm", one],
      ["race-films", one],
    ]);
    const paths = suggestTargets(targets, unread, ["dm", "board", "gone"], "race-films").map(({ path }) => path);
    expect(paths).toEqual(["run/the-race", "run/dm", "run/race-day", "run/board"]);
  });
});
