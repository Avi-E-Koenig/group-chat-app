import { expect, it } from "vitest";
import { holdOrder, sortChannels, sortDirect } from "./list-order";

const channel = (name: string, isMain = false) => ({
  ...{ id: name, name, isMain, isPrivate: false, topic: "", createdBy: null, memberIds: [] },
});
const direct = (id: string) => ({ id, personId: id });

it("puts the main channel first and the others from A to Z", () => {
  const sorted = sortChannels([
    channel("zoo"),
    channel("Éclair"),
    channel("welcome", true),
    channel("bar"),
    channel("fig"),
  ]);
  expect(sorted.map(({ name }) => name)).toEqual(["welcome", "bar", "Éclair", "fig", "zoo"]);
});

it("moves a direct message to the top when something happens there, and keeps the rest in place", () => {
  const list = [direct("a"), direct("b"), direct("c"), direct("d")];
  const moved = new Map([
    ["c", 1],
    ["b", 2],
  ]);
  expect(sortDirect(list, moved).map(({ id }) => id)).toEqual(["b", "c", "a", "d"]);
});

it("holds the order on screen, without the ones that went, and with new ones at the end", () => {
  expect(holdOrder(["a", "b", "c"], ["d", "c", "a"])).toEqual(["a", "c", "d"]);
});
