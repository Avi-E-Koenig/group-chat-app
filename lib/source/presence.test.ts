import { beforeEach, afterEach, expect, it, vi } from "vitest";
import { createPresence, GRACE_MS, type Present, type PresenceState } from "./presence.ts";

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

function open(clubs = ["run", "film"]) {
  let hear: (clubId: string, present: Present) => void = () => {};
  const follow = vi.fn<(ids: string[], shown: string | null) => void>();
  const stop = vi.fn();
  const ids = { now: clubs };
  const presence = createPresence(
    {
      watchPresence(listen) {
        hear = listen;
        return { follow, stop };
      },
    },
    () => ids.now,
  );
  const { store } = presence;
  store.show("run");
  const changed = vi.fn();
  const unsubscribe = store.subscribe(changed);
  return {
    ...{ ids, follow, stop, store, changed, unsubscribe, clubsChanged: presence.follow },
    now: () => Object.fromEntries(store.getPresent()),
    hear: (clubId: string, present: Record<string, PresenceState>) => hear(clubId, new Map(Object.entries(present))),
  };
}

it("is in all their clubs and listens to the one on screen", () => {
  const { store, ids, follow, clubsChanged } = open();
  expect(follow).toHaveBeenLastCalledWith(["run", "film"], "run");
  store.show("film");
  expect(follow).toHaveBeenLastCalledWith(["run", "film"], "film");
  ids.now = ["run"];
  clubsChanged();
  expect(follow).toHaveBeenLastCalledWith(["run"], null);
});

it("doesn't flash someone offline who reloads", () => {
  const { hear, now, changed } = open();
  hear("run", { ann: "online", ben: "online" });
  changed.mockClear();
  hear("run", { ann: "online" });
  vi.advanceTimersByTime(GRACE_MS - 1);
  expect(now()).toEqual({ ann: "online", ben: "online" });
  hear("run", { ann: "online", ben: "online" });
  vi.advanceTimersByTime(GRACE_MS * 2);
  expect(now()).toEqual({ ann: "online", ben: "online" });
  expect(changed).not.toHaveBeenCalled();
});

it("shows someone offline once they stay gone, counted from when they left", () => {
  const { hear, now } = open();
  hear("run", { ann: "online", ben: "away" });
  hear("run", { ann: "online" });
  vi.advanceTimersByTime(GRACE_MS - 1);
  hear("run", { ann: "away" });
  expect(now()).toEqual({ ann: "away", ben: "away" });
  vi.advanceTimersByTime(1);
  expect(now()).toEqual({ ann: "away" });
});

it("shows away at once, and again when they are back", () => {
  const { hear, now } = open();
  hear("run", { ben: "online" });
  hear("run", { ben: "away" });
  expect(now()).toEqual({ ben: "away" });
  hear("run", { ben: "online" });
  expect(now()).toEqual({ ben: "online" });
});

it("takes nobody along to another club, also not from a late answer or a timer", () => {
  const { store, hear, now } = open();
  hear("run", { ann: "online", ben: "online" });
  hear("run", { ann: "online" });
  store.show("film");
  expect(now()).toEqual({});
  hear("run", { ann: "online", ben: "online" });
  expect(now()).toEqual({});
  hear("film", { ann: "online", ben: "online" });
  vi.advanceTimersByTime(GRACE_MS * 2);
  expect(now()).toEqual({ ann: "online", ben: "online" });
});

it("forgets a club they lost, and leaves when nobody is looking any more", () => {
  const { ids, hear, now, clubsChanged, unsubscribe, stop } = open();
  hear("run", { ann: "online", ben: "online" });
  ids.now = ["film"];
  clubsChanged();
  expect(now()).toEqual({});
  unsubscribe();
  expect(stop).toHaveBeenCalledOnce();
});
