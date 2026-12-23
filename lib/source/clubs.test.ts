import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Club, Home } from "../domain/chat.ts";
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
    editProfile: vi.fn<ClubsBackend["editProfile"]>(async () => {}),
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
