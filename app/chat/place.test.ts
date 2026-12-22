import { describe, expect, it } from "vitest";
import type { Club } from "@/lib/domain/chat";
import { findPlace } from "./place";

const channel = (id: string) => ({
  id,
  isPrivate: false,
  name: id,
  topic: "",
  isMain: false,
  createdBy: null,
  memberIds: [],
});
const club = (id: string, channels: Club["channels"]): Club => ({
  id,
  name: id,
  description: "",
  role: "member",
  crest: "run",
  colorPair: "towpath",
  memberIds: ["ann", "ben", "cat"],
  ownerId: null,
  adminIds: [],
  channels,
  unjoined: [{ id: `${id}-unjoined`, name: "unjoined", topic: "", isPrivate: false, members: 1 }],
  directMessages: [
    { id: `${id}-dm`, personId: "ben" },
    { id: `${id}-old`, personId: null },
  ],
});
const clubs = [
  club("run", [channel("thursday"), channel("race")]),
  club("film", [{ id: "committee", isPrivate: true }, channel("friday")]),
  club("quiet", []),
];
const find = (path: string, start = {}) => {
  const place = findPlace(clubs, path.split("/").filter(Boolean), start);
  return place && [place.club.id, place.channel?.id, place.isListOnPhone];
};

describe("findPlace", () => {
  it("starts in the first club's first channel, unless told otherwise", () => {
    expect(find("")).toEqual(["run", "thursday", false]);
    expect(find("", { clubId: "film", channelId: "friday" })).toEqual(["film", "friday", false]);
    expect(findPlace([], [])).toBeNull();
  });

  it("opens a club, and one of its channels", () => {
    expect(find("film")).toEqual(["film", "friday", true]);
    expect(find("run/race")).toEqual(["run", "race", false]);
    expect(find("quiet")).toEqual(["quiet", undefined, true]);
  });

  it("opens a direct message by its own address, or by the person's even before there is one", () => {
    const direct = (segment: string) => findPlace(clubs, ["run", segment], {}, "ann")?.direct;
    expect(direct("run-dm")).toEqual({ id: "run-dm", personId: "ben" });
    expect(direct("@ben")).toEqual({ id: "run-dm", personId: "ben" });
    expect(direct("run-old")).toEqual({ id: "run-old", personId: null });
    expect(direct("@cat")).toEqual({ personId: "cat" });
    for (const nobody of ["@ann", "@dan", "@", "film-dm"])
      expect(findPlace(clubs, ["run", nobody], {}, "ann")).toBeNull();
  });

  it.each(["other", "other/race", "film/race", "film/committee", "run/run-unjoined", "run/race/more"])(
    "finds nothing at %s, whatever the reason",
    (path) => expect(find(path)).toBeNull(),
  );
});
