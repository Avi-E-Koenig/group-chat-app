import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { createLive, stateOf } from "./live.ts";

/** Ably as far as presence needs it. The tests that use the real one are in `live.live.test.ts`. */
type Listener = (change: { resumed?: boolean; reason?: unknown }) => void;
const fake = vi.hoisted(() => ({ client: {} as object }));
vi.mock("@ably/pubsub-device", () => ({ createClient: () => fake.client }));

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => (resolve = done));
  return { promise, resolve };
}
const flush = () => new Promise((done) => setTimeout(done));

const tab = (clientId: string, away: boolean, timestamp: number) => ({ clientId, data: { away }, timestamp });

it("counts the most active tab or device, whichever came last", () => {
  const present = [tab("ben", false, 1), tab("ben", true, 2), tab("cat", true, 3), tab("ann", false, 4)];
  expect([...stateOf(present, "ann", false)]).toEqual([
    ["ann", "online"],
    ["cat", "away"],
    ["ben", "online"],
  ]);
});

it("has the viewer from the start, and away only if no other tab of theirs is active", () => {
  expect([...stateOf([], "ann", false)]).toEqual([["ann", "online"]]);
  expect([...stateOf([], "ann", true)]).toEqual([["ann", "away"]]);
  expect([...stateOf([tab("ann", false, 1), tab("ann", true, 2)], "ann", true)]).toEqual([["ann", "online"]]);
  expect([...stateOf([tab("ann", true, 1)], "ann", false)]).toEqual([["ann", "online"]]);
});

it("takes whatever else someone enters with as online", () => {
  expect([...stateOf([{ clientId: "ben", data: "away", timestamp: 1 }], "ann", false)][0]).toEqual(["ben", "online"]);
});

describe("watching a club", () => {
  beforeEach(() => {
    vi.stubGlobal("window", new EventTarget());
    vi.stubGlobal("document", new EventTarget());
  });
  afterEach(() => void vi.unstubAllGlobals());

  function open() {
    let onAttached: Listener = () => {};
    const presence = {
      get: vi.fn(async () => [tab("ben", false, 1)]),
      update: vi.fn(async () => {}),
      subscribe: vi.fn(async () => {}),
      unsubscribe: vi.fn(),
    };
    const channel = {
      ...{ state: "attached", presence, off: vi.fn(), attach: vi.fn(), detach: vi.fn(async () => {}) },
      setOptions: vi.fn(async () => {}),
      on: vi.fn((names: unknown, listener?: Listener) => {
        if (Array.isArray(names)) onAttached = listener!;
      }),
    };
    fake.client = { channels: { get: () => channel }, connection: { state: "connected", connect() {} }, close() {} };
    const heard: string[][] = [];
    const live = createLive("ann", { getToken: () => Promise.reject(new Error("not asked")) });
    const watch = live.watchPresence((_clubId, present) => heard.push([...present.keys()]));
    return {
      ...{ presence, channel, heard, watch },
      attached: (change: Parameters<Listener>[0]) => onAttached(change),
    };
  }

  it("doesn't ask about a club it has left, because asking would attach it again", async () => {
    const { presence, channel, watch } = open();
    const settling = deferred<void>();
    channel.setOptions.mockReturnValue(settling.promise);
    watch.follow(["run"], "run");
    watch.stop();
    settling.resolve();
    await flush();
    expect(presence.get).not.toHaveBeenCalled();
  });

  it("ignores an answer from before they looked elsewhere and came back", async () => {
    const { presence, heard, watch } = open();
    const old = deferred<ReturnType<typeof tab>[]>();
    presence.get.mockReturnValueOnce(old.promise);
    watch.follow(["run"], "run");
    await flush();
    watch.follow(["run"], null);
    watch.follow(["run"], "run");
    await flush();
    expect(heard).toEqual([["ben", "ann"]]);
    old.resolve([tab("gone", false, 1)]);
    await flush();
    expect(heard).toEqual([["ben", "ann"]]);
  });

  it("says again how they are when Ably may not know, and only then", async () => {
    const { presence, watch, attached } = open();
    watch.follow(["run"], null);
    await flush();
    expect(presence.update).toHaveBeenCalledTimes(1);
    attached({ resumed: true });
    expect(presence.update).toHaveBeenCalledTimes(1);
    attached({ resumed: false });
    await flush();
    expect(presence.update).toHaveBeenCalledTimes(2);
    presence.update.mockRejectedValueOnce(new Error("no connection"));
    attached({ resumed: true, reason: "couldn't enter again" });
    await flush();
    attached({ resumed: true });
    expect(presence.update).toHaveBeenCalledTimes(4);
  });
});

it("hears on the viewer's own channel that a setting changed on another device, until it stops", async () => {
  vi.stubGlobal("window", new EventTarget());
  vi.stubGlobal("document", new EventTarget());
  onTestFinished(() => void vi.unstubAllGlobals());
  const subscribed = new Map<string, (message: { data?: unknown }) => void>();
  const own = {
    on: vi.fn(),
    off: vi.fn(),
    detach: vi.fn(async () => {}),
    subscribe: vi.fn(async (name: string, listen: () => void) => void subscribed.set(name, listen)),
    unsubscribe: vi.fn((name: string) => void subscribed.delete(name)),
  };
  const get = vi.fn((name: string) => (name === "user:ann" ? own : undefined));
  fake.client = { channels: { get }, connection: { state: "connected", connect() {} }, close() {} };
  const heard: unknown[] = [];
  const live = createLive("ann", { getToken: () => Promise.reject(new Error("not asked")) });
  const watch = live.watch((event) => heard.push(event));
  subscribed.get("settings")!({ data: { type: "settings", level: "muted" } });
  subscribed.get("settings")!({ data: { type: "something newer" } });
  expect(heard).toEqual([{ type: "settings" }]);
  watch.stop();
  expect(subscribed.size).toBe(0);
});
