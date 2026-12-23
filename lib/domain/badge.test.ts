import { describe, expect, it } from "vitest";
import { badgeOf, badgesOf, isLit, litThreads, newActivity, sumBadges, threadBadge } from "./badge.ts";
import type { Club, OpenChannel } from "./chat.ts";
import type { MeetupNews } from "./meetup.ts";
import type { Level } from "./notify.ts";

const counts = { count: 5, mentions: 1, replies: 2 };
const shown = (
  level: Level,
  { isQuiet = false, isDirect = false, news }: { isQuiet?: boolean; isDirect?: boolean; news?: MeetupNews } = {},
) => JSON.parse(JSON.stringify(badgeOf(counts, { level, isQuiet, isDirect, news }) ?? null));

describe("a channel's badge", () => {
  it("shows as much as its level lets through", () => {
    expect(shown("everything")).toEqual({ ...counts, isBold: true });
    expect(shown("mentions")).toEqual({ count: 0, mentions: 1, replies: 2, isBold: true });
    expect(shown("muted")).toEqual({ count: 0, mentions: 1, isBold: false });
  });

  it("has nothing to show for messages in a muted channel, and is only bold for them in one with mentions only", () => {
    const messages = { count: 5, mentions: 0 };
    expect(badgeOf(messages, { level: "muted", isQuiet: false })).toBeUndefined();
    const badge = badgeOf(messages, { level: "mentions", isQuiet: false })!;
    expect([badge.isBold, isLit(badge)]).toEqual([true, false]);
    expect(badgeOf(undefined, { level: "everything", isQuiet: false })).toBeUndefined();
  });

  it("lets changes to their meet-ups through any level", () => {
    for (const level of ["everything", "mentions", "muted"] as const)
      expect(shown(level, { news: "changed" }).news, level).toBe("changed");
  });

  it("is empty in quiet hours, but for a canceled meet-up, and the name stays bold", () => {
    const quiet = { count: 0, mentions: 0 };
    expect(shown("everything", { isQuiet: true })).toEqual({ ...quiet, isBold: true });
    expect(shown("everything", { isQuiet: true, news: "changed" })).toEqual({ ...quiet, isBold: true });
    expect(shown("mentions", { isQuiet: true, news: "canceled" })).toEqual({
      ...quiet,
      isBold: true,
      news: "canceled",
    });
    expect(shown("muted", { isQuiet: true, news: "canceled" })).toEqual({ ...quiet, isBold: false, news: "canceled" });
    expect(shown("muted", { isQuiet: true, news: "changed" })).toBeNull();
  });

  it("counts everything in a direct message as addressed to them, and only mentions once it is muted", () => {
    expect(shown("everything", { isDirect: true })).toEqual({ count: 5, mentions: 0, direct: 5, isBold: true });
    expect(shown("muted", { isDirect: true })).toEqual({ count: 0, mentions: 1, isBold: false });
    expect(shown("everything", { isDirect: true, isQuiet: true })).toEqual({ count: 0, mentions: 0, isBold: true });
  });
});

const channel = (id: string, extra: Partial<OpenChannel> = {}): OpenChannel => ({
  ...{ id, name: id, topic: "", isPrivate: false, isMain: false, createdBy: null, memberIds: [] },
  ...extra,
});
const club = (extra: Partial<Club> = {}): Club => ({
  ...{ id: "run", name: "Run", description: "", crest: "run", colorPair: "slate", role: "member" },
  ...{ memberIds: [], ownerId: null, adminIds: [], unjoined: [] },
  channels: [
    channel("open"),
    channel("chat", { level: "mentions" }),
    channel("noise", { level: "muted" }),
    { id: "h", isPrivate: true },
  ],
  directMessages: [{ id: "dm", personId: "ann" }],
  ...extra,
});
const unread = new Map(["open", "chat", "noise", "dm"].map((id) => [id, { count: 3, mentions: 0 }]));

describe("a club's badge", () => {
  it("adds up what its channels show", () => {
    const badges = badgesOf([club()], unread, false);
    expect([...badges.keys()]).toEqual(["open", "chat", "dm"]);
    expect(sumBadges(club(), badges)).toMatchObject({ count: 6, direct: 3, isBold: true });
    expect(sumBadges(club(), badges, "dm")).toMatchObject({ count: 3, direct: 0 });
    expect(isLit(sumBadges(club(), badgesOf([club()], unread, true)))).toBe(false);
  });

  it("is only what is in direct messages when the club is muted, whatever its channels are set to", () => {
    const badges = badgesOf([club({ isMuted: true })], unread, false);
    expect([...badges.keys()]).toEqual(["dm"]);
  });

  it("puts a cancellation before any other change", () => {
    const meetup = (news: MeetupNews) => ({ news }) as OpenChannel["meetup"];
    const channels = [channel("a", { meetup: meetup("canceled") }), channel("b", { meetup: meetup("changed") })];
    for (const order of [channels, channels.toReversed()]) {
      const one = club({ channels: order });
      expect(sumBadges(one, badgesOf([one], new Map(), false)).news).toBe("canceled");
    }
  });
});

describe("threads", () => {
  const threads = new Map([
    ["one", { channelId: "open", count: 3, mentions: 1 }],
    ["two", { channelId: "open", count: 2, mentions: 0 }],
    ["else", { channelId: "chat", count: 9, mentions: 9 }],
  ]);
  const lit = (level: Level, isQuiet = false) =>
    [...litThreads(threads, "open", { level, isQuiet })].map(([id, { count, mentions }]) => [id, count, mentions]);

  it("show what is new under the same rules, and only in their own channel", () => {
    for (const level of ["everything", "mentions"] as const)
      expect(lit(level)).toEqual([
        ["one", 3, 1],
        ["two", 2, 0],
      ]);
    expect(lit("muted")).toEqual([["one", 1, 1]]);
    expect(lit("everything", true)).toEqual([]);
  });

  it("add up for the channel that is open", () => {
    expect(threadBadge(threads, "open", { level: "everything", isQuiet: false })).toMatchObject({
      ...{ count: 0, replies: 5, mentions: 1 },
    });
    expect(threadBadge(threads, "none", { level: "everything", isQuiet: false })).toBeUndefined();
  });
});

describe("the badge of Activity", () => {
  const channel = (id: string, news?: MeetupNews) => ({ id, name: id, meetup: { news } }) as unknown as OpenChannel;
  const clubs = [{ channels: [channel("a", "changed"), channel("b")] }, { channels: [channel("c", "canceled")] }];

  it("adds up messages and meet-ups, and in quiet hours leaves only the canceled ones", () => {
    expect(newActivity(3, clubs as Club[], false)).toBe(5);
    expect(newActivity(3, clubs as Club[], true)).toBe(1);
    expect(newActivity(0, [], false)).toBe(0);
  });
});
