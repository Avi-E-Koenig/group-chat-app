import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Club, Home, OpenChannel } from "../domain/chat.ts";
import type { ClubDetails } from "../domain/club.ts";
import { type ClubsBackend, createClubs } from "./clubs.ts";

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());
const flush = () => vi.advanceTimersByTimeAsync(0);
const homeOf = (...ids: string[]): Home => ({
  clubs: [],
  people: ids.map((id) => ({ id, name: id, avatarSeed: id })),
});
const details: ClubDetails = { name: "Chess", description: "", crest: "dice", colorPair: "plum" };

function start(home = homeOf("ann")) {
  const backend = {
    fetchHome: vi.fn<ClubsBackend["fetchHome"]>(async () => homeOf("ann")),
    create: vi.fn<ClubsBackend["create"]>(async () => ({ clubId: "new" })),
    edit: vi.fn<ClubsBackend["edit"]>(async () => {}),
    resetInvite: vi.fn<ClubsBackend["resetInvite"]>(async () => {}),
    removeFromClub: vi.fn<ClubsBackend["removeFromClub"]>(async () => {}),
    setRole: vi.fn<ClubsBackend["setRole"]>(async () => {}),
    deleteClub: vi.fn<ClubsBackend["deleteClub"]>(async () => {}),
    createChannel: vi.fn<ClubsBackend["createChannel"]>(async () => ({ channelId: "new" })),
    editChannel: vi.fn<ClubsBackend["editChannel"]>(async () => ({ channelId: "open" })),
    deleteChannel: vi.fn<ClubsBackend["deleteChannel"]>(async () => ({ channelId: "open" })),
    addToChannel: vi.fn<ClubsBackend["addToChannel"]>(async () => ({ channelId: "open" })),
    sendDirect: vi.fn<ClubsBackend["sendDirect"]>(async () => ({ channelId: "dm" })),
    removeFromChannel: vi.fn<ClubsBackend["removeFromChannel"]>(async () => ({ channelId: "open" })),
    planMeetup: vi.fn<ClubsBackend["planMeetup"]>(async () => ({ channelId: "open" })),
    editMeetup: vi.fn<ClubsBackend["editMeetup"]>(async () => ({ channelId: "open" })),
    cancelMeetup: vi.fn<ClubsBackend["cancelMeetup"]>(async () => ({ channelId: "open" })),
    setGoing: vi.fn<ClubsBackend["setGoing"]>(async () => ({ channelId: "open" })),
    seeMeetups: vi.fn<ClubsBackend["seeMeetups"]>(async () => {}),
    editProfile: vi.fn<ClubsBackend["editProfile"]>(async () => {}),
    setLevel: vi.fn<ClubsBackend["setLevel"]>(async () => {}),
    setClubMuted: vi.fn<ClubsBackend["setClubMuted"]>(async () => {}),
    setQuietHours: vi.fn<ClubsBackend["setQuietHours"]>(async () => {}),
    fetchQuietUntil: vi.fn<ClubsBackend["fetchQuietUntil"]>(async () => null),
  };
  const onChange = vi.fn();
  return { backend, onChange, ...createClubs("ann", backend, home, onChange) };
}

it("says nothing when nothing changed", async () => {
  const t = start();
  const before = t.store.getHome();
  await t.refresh();
  expect(t.store.getHome()).toBe(before);
  expect(t.onChange).not.toHaveBeenCalled();
});

it("has the new club by the time creating it answers, even if an older answer was on its way", async () => {
  const t = start();
  let answerOld!: (home: Home) => void;
  t.backend.fetchHome.mockImplementationOnce(() => new Promise((resolve) => (answerOld = resolve)));
  t.backend.fetchHome.mockImplementation(async () => homeOf("ann", "new"));
  void t.refresh();
  const creating = t.store.create(details);
  await flush();
  answerOld(homeOf("ann"));
  expect(await creating).toEqual({ clubId: "new" });
  expect(t.store.getHome().people).toHaveLength(2);
});

it("looks again when someone who isn't in the club writes, but not twice for one message", async () => {
  const run: Club = {
    ...{
      id: "run",
      name: "Run",
      description: "",
      crest: "run",
      colorPair: "slate",
      role: "member",
      ownerId: "ann",
      adminIds: [],
      unjoined: [],
      directMessages: [],
    },
    memberIds: ["ann", "cat"],
    channels: [
      {
        id: "open",
        isPrivate: false,
        name: "open",
        topic: "",
        isMain: true,
        createdBy: null,
        memberIds: ["ann", "cat"],
      },
    ],
  };
  // Ben is known from somewhere else.
  const t = start({ clubs: [run], people: homeOf("ann", "ben", "cat").people });
  const wrote = async (authorId: string, seq: number) => {
    t.backend.fetchHome.mockClear();
    t.meet("open", [{ authorId, seq }]);
    await flush();
    return t.backend.fetchHome.mock.calls.length;
  };
  t.backend.fetchHome.mockImplementation(async () => t.store.getHome());
  expect(await wrote("ann", 1)).toBe(0);
  expect(await wrote("cat", 2)).toBe(0);
  expect(await wrote("ben", 3)).toBe(1);
  expect(await wrote("ben", 3)).toBe(0);
  // Back after leaving.
  expect(await wrote("ben", 4)).toBe(1);
});

it("keeps what it has while the server can't be reached, and tries again", async () => {
  const t = start();
  t.backend.fetchHome.mockRejectedValueOnce(new Error("offline")).mockResolvedValue(homeOf("ann", "ben"));
  await t.refresh();
  expect(t.store.getHome().people).toHaveLength(1);
  await vi.advanceTimersByTimeAsync(1000);
  expect(t.store.getHome().people).toHaveLength(2);
  expect(t.onChange).toHaveBeenCalledTimes(1);
});

it("reports a change that failed", async () => {
  const t = start();
  t.backend.create.mockRejectedValue(new Error("offline"));
  t.backend.edit.mockRejectedValue(new Error("offline"));
  expect(await t.store.create(details)).toBeNull();
  expect(await t.store.edit("run", details)).toBe(false);
});

it("doesn't call a reset done while only the old link can be shown", async () => {
  const t = start();
  t.backend.fetchHome.mockRejectedValue(new Error("offline"));
  expect(await t.store.resetInvite("run")).toBe(false);
});

describe("saying whether you're going", () => {
  const withMeetup = (goingIds: string[], canceledReason: string | null = null): Home => ({
    people: [],
    clubs: [
      {
        ...{ id: "run", name: "Run", description: "", crest: "run", colorPair: "slate", role: "member" },
        ...{ ownerId: "ben", adminIds: [], unjoined: [], directMessages: [], memberIds: ["ann", "ben"] },
        channels: [
          {
            ...{ id: "open", isPrivate: false, name: "open", topic: "", isMain: true, createdBy: null },
            memberIds: ["ann", "ben"],
            meetup: {
              ...{ id: "m", title: "Run", place: "Bridge", measure: "8 km", organizerId: "ben", goingIds, rev: 0 },
              ...{ startsLocal: "2030-01-01T19:00", timeZone: "UTC", startsAt: "2030-01-01T19:00:00Z", canceledReason },
            },
          },
        ],
      },
    ],
  });
  const going = (t: ReturnType<typeof start>) =>
    (t.store.getHome().clubs[0]!.channels[0] as OpenChannel).meetup!.goingIds;

  it("survives an answer from before it, and goes back when it fails", async () => {
    const t = start(withMeetup(["ben"]));
    t.backend.fetchHome.mockImplementation(async () => withMeetup(["cat", "ben"]));
    let save!: () => void;
    t.backend.setGoing.mockImplementationOnce(
      () => new Promise((_, reject) => (save = () => reject(new Error("offline")))),
    );
    const done = t.store.setGoing("m", true);
    expect(going(t)).toEqual(["ben", "ann"]);
    await t.refresh();
    expect(going(t)).toEqual(["cat", "ben", "ann"]);
    save();
    expect(await done).toBeNull();
    expect(going(t)).toEqual(["cat", "ben"]);
  });

  it("sends one at a time, and only the last of several", async () => {
    const t = start(withMeetup(["ben"]));
    const saves: (() => void)[] = [];
    t.backend.setGoing.mockImplementation(
      () => new Promise((resolve) => saves.push(() => resolve({ channelId: "open" }))),
    );
    t.backend.fetchHome.mockImplementation(async () => withMeetup(["ben"]));
    const all = [true, false, true, false].map((on) => t.store.setGoing("m", on));
    expect(going(t)).toEqual(["ben"]);
    saves[0]!();
    await flush();
    expect(t.backend.setGoing.mock.calls).toEqual([
      ["m", true],
      ["m", false],
    ]);
    saves[1]!();
    await Promise.all(all);
    expect(t.backend.setGoing).toHaveBeenCalledTimes(2);
    expect(going(t)).toEqual(["ben"]);
  });

  it("stays when it was saved but we couldn't look, and isn't shown on a canceled one", async () => {
    const t = start(withMeetup(["ben"]));
    t.backend.fetchHome.mockRejectedValue(new Error("offline"));
    await t.store.setGoing("m", true);
    expect(going(t)).toEqual(["ben", "ann"]);

    t.backend.fetchHome.mockImplementation(async () => withMeetup(["ben"], "Storm"));
    t.backend.setGoing.mockImplementation(() => new Promise(() => {}));
    await t.refresh();
    void t.store.setGoing("m", true);
    expect(going(t)).toEqual(["ben"]);
  });

  it("goes back to the last answer that was saved, not to the first", async () => {
    const t = start(withMeetup(["ben"]));
    t.backend.fetchHome.mockRejectedValue(new Error("offline"));
    t.backend.setGoing.mockResolvedValueOnce({ channelId: "open" }).mockRejectedValueOnce(new Error("offline"));
    const done = t.store.setGoing("m", true);
    void t.store.setGoing("m", false);
    expect(await done).toBeNull();
    expect(going(t)).toEqual(["ben", "ann"]);
  });

  it("counts as saved when only the reply got lost", async () => {
    const t = start(withMeetup(["ben"]));
    t.backend.setGoing.mockRejectedValue(new Error("offline"));
    t.backend.fetchHome.mockImplementation(async () => withMeetup(["ben", "ann"]));
    expect(await t.store.setGoing("m", true)).toEqual({ channelId: "open" });
  });
});

describe("a setting", () => {
  const hours = { starts: "22:00", ends: "08:00", timeZone: "Europe/London" };

  it("shows at once, and goes back when it couldn't be saved", async () => {
    const t = start();
    t.backend.setQuietHours.mockRejectedValueOnce(new Error("offline"));
    const saving = t.store.setQuietHours(hours);
    expect(t.store.getHome().quietHours).toEqual(hours);
    await flush();
    expect(await saving).toBe(false);
    expect(t.store.getHome().quietHours).toBeUndefined();
  });

  it("stays when it was saved and only looking again failed", async () => {
    const t = start();
    t.backend.fetchHome.mockRejectedValueOnce(new Error("offline"));
    const saving = t.store.setQuietHours(hours);
    await flush();
    expect(await saving).toBe(true);
    expect(t.store.getHome().quietHours).toEqual(hours);
  });

  it("is saved one request at a time, so the last of several choices wins", async () => {
    const t = start();
    let answer!: () => void;
    t.backend.setLevel.mockImplementationOnce(() => new Promise<void>((resolve) => (answer = resolve)));
    const all = (["mentions", "muted", "everything"] as const).map((level) => t.store.setLevel("open", level));
    await flush();
    expect(t.backend.setLevel).toHaveBeenCalledTimes(1);
    answer();
    await flush();
    expect(await Promise.all(all)).toEqual([true, true, true]);
    expect(t.backend.setLevel.mock.calls).toEqual([
      ["open", "mentions"],
      ["open", "everything"],
    ]);
  });
});
