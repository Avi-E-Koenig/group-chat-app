import { describe, expect, it, onTestFinished } from "vitest";
import { COUNT_LIMIT, MAX_BODY, MAX_NEW_LOADED, MAX_PAGE, PAGE_SIZE } from "../domain/chat.ts";
import { type Club, isOpen } from "../domain/chat.ts";
import { ACTIVITY_PAGE } from "../domain/activity.ts";
import { SEARCH_PAGE } from "../domain/search.ts";
import { WINDOW_SIDE } from "../domain/window.ts";
import { type MeetupDetails, momentOf, wallTime } from "../domain/meetup.ts";
import type { ChannelView, ChatSource } from "./chat-source.ts";
import type { NewPhoto, PhotoView } from "./photos.ts";

export type ContractSetup = {
  source: ChatSource;
  /** A channel the viewer is in, with at least one message from someone else. */
  channelId: string;
  /** A channel that exists but that the viewer isn't in. */
  forbiddenId: string;
  /** Someone else posts, with a photo that is described like that. `silently` loses the live hint. */
  otherPosts: (body: string, options?: { silently?: boolean; photo?: string }) => Promise<void>;
  /** Someone else replies to the message with this text. */
  otherReplies: (parent: string, body: string, options?: { silently?: boolean }) => Promise<void>;
  /** The viewer reads all of the thread below the message with this text on another device. */
  readThreadElsewhere: (parent: string) => Promise<void>;
  /** Someone else, whose id is "ann", reacts to the message with this text. */
  otherReacts: (body: string, emoji: string) => Promise<void>;
  /** Someone else, whose id is "ann", plans a meet-up. Null where nobody else can. */
  otherPlans: ((details: MeetupDetails) => Promise<void>) | null;
  /** The viewer mutes the channel on another device. Null where there is no other. */
  mutesElsewhere: (() => Promise<void>) | null;
  /** The viewer reads everything in the channel on another device. */
  readElsewhere: () => Promise<void>;
  /** The connection comes back, or the tab is looked at again. */
  resync: () => void;
};

/** What the screens rely on, whoever is behind `ChatSource`. Every implementation runs all of it. */
export function describeChatSource(name: string, setUp: () => Promise<ContractSetup>) {
  async function open(setup: ContractSetup, channelId = setup.channelId) {
    const channel = setup.source.channel(channelId);
    const seen: ChannelView[] = [];
    onTestFinished(channel.subscribe(() => seen.push(channel.getView())));
    await expect.poll(() => channel.getView().status).not.toBe("loading");
    return { channel, seen };
  }
  const bodies = (view: ChannelView) => view.messages.map(({ body }) => body);

  describe(`ChatSource: ${name}`, () => {
    it("loads the channel's messages, oldest first", async () => {
      const { channel } = await open(await setUp());
      const times = channel.getView().messages.map(({ createdAt }) => createdAt);
      expect(times.length).toBeGreaterThan(0);
      expect(times).toEqual(times.toSorted());
    });

    it("shows nothing of a channel the viewer isn't in", async () => {
      const setup = await setUp();
      const { channel } = await open(setup, setup.forbiddenId);
      expect(channel.getView()).toMatchObject({ status: "no-access", messages: [] });
    });

    it("shows your message at once, then as sent, in the same row", async () => {
      const { channel, seen } = await open(await setUp());
      seen.length = 0;
      channel.send("  on my way  ");
      expect(channel.getView().messages.at(-1)).toMatchObject({ body: "on my way", state: "sending" });
      await expect.poll(() => channel.getView().messages.at(-1)?.state).toBe("sent");
      const mine = seen.map((view) => view.messages.filter(({ body }) => body === "on my way"));
      expect(mine.every((rows) => rows.length === 1)).toBe(true);
      expect(new Set(mine.flat().map(({ key }) => key)).size).toBe(1);
    });

    it("ignores an empty message", async () => {
      const { channel } = await open(await setUp());
      const before = channel.getView().messages.length;
      channel.send("  \n ");
      expect(channel.getView().messages).toHaveLength(before);
    });

    it("shows what someone else posts, without being asked to look", async () => {
      const setup = await setUp();
      const { channel } = await open(setup);
      await setup.otherPosts("hello from outside");
      await expect.poll(() => bodies(channel.getView()).at(-1)).toBe("hello from outside");
    });

    it("finds a message whose hint was lost, on the next look", async () => {
      const setup = await setUp();
      const { channel } = await open(setup);
      await setup.otherPosts("missed", { silently: true });
      setup.resync();
      await expect.poll(() => bodies(channel.getView()).at(-1)).toBe("missed");
    });

    it("loads older messages a page at a time, back to the first", async () => {
      const setup = await setUp();
      for (let i = 1; i <= PAGE_SIZE * 2; i++) await setup.otherPosts(`message ${i}`, { silently: true });
      await setup.readElsewhere();
      const { channel } = await open(setup);
      expect(bodies(channel.getView())[0]).toBe(`message ${PAGE_SIZE + 1}`);
      expect(channel.getView().messages).toHaveLength(PAGE_SIZE);
      expect(channel.getView().older).toBe("more");

      channel.loadOlder();
      channel.loadOlder();
      expect(channel.getView().older).toBe("loading");
      await expect.poll(() => bodies(channel.getView())[0]).toBe("message 1");
      expect(channel.getView().messages).toHaveLength(PAGE_SIZE * 2);

      channel.loadOlder();
      await expect.poll(() => channel.getView().older).toBe("none");
      const all = bodies(channel.getView());
      expect(all.length).toBeGreaterThan(PAGE_SIZE * 2);
      expect(new Set(channel.getView().messages.map(({ key }) => key)).size).toBe(all.length);
    });

    /** Watches the counts, with nothing unread to begin with. */
    async function count(setup: ContractSetup) {
      const { unread } = setup.source;
      onTestFinished(unread.subscribe(() => {}));
      await setup.readElsewhere();
      await expect.poll(() => unread.getCounts().get(setup.channelId)).toBeUndefined();
      return () => unread.getCounts().get(setup.channelId)?.count ?? 0;
    }

    it("counts what others post in a channel that isn't open, until it has been seen", async () => {
      const setup = await setUp();
      const unread = await count(setup);
      await setup.otherPosts("one");
      await expect.poll(unread).toBe(1);
      await setup.otherPosts("two");
      await expect.poll(unread).toBe(2);
      expect(setup.source.unread.getCounts().has(setup.forbiddenId)).toBe(false);

      const { channel } = await open(setup);
      channel.looked(false);
      expect(unread()).toBe(2);
      expect(channel.getView().unread).toBe(2);
      const line = channel.getView().newFrom;
      expect(channel.getView().messages.find(({ key }) => key === line?.key)?.body).toBe("one");

      channel.looked(true);
      expect(unread()).toBe(0);
      // The line stays where it was, so they can still see what was new.
      expect(channel.getView()).toMatchObject({ unread: 0, newFrom: line });
      setup.resync();
      await setup.otherPosts("three");
      await expect.poll(unread).toBe(1);
    });

    it("changes your own message in place, and only yours", async () => {
      const setup = await setUp();
      const { channel } = await open(setup);
      channel.send("frist");
      await expect.poll(() => channel.getView().messages.at(-1)?.state).toBe("sent");
      const { key } = channel.getView().messages.at(-1)!;
      await setup.otherPosts("after it");
      await expect.poll(() => bodies(channel.getView()).at(-1)).toBe("after it");

      expect(await channel.edit(key, " first ")).toBe(true);
      const message = () => channel.getView().messages.find((item) => item.key === key);
      expect(message()).toMatchObject({ body: "first", edited: true, deleted: false });
      expect(await channel.edit(key, "x".repeat(MAX_BODY + 1))).toBe(false);
      expect(message()).toMatchObject({ body: "first" });

      expect(await channel.remove(key)).toBe(true);
      expect(message()).toMatchObject({ body: "", deleted: true });
      expect(await channel.edit(key, "back again")).toBe(false);
      setup.resync();
      await setup.otherPosts("later");
      await expect.poll(() => bodies(channel.getView()).at(-1)).toBe("later");
      expect(message()).toMatchObject({ body: "", deleted: true });

      const theirs = channel.getView().messages.at(-1)!.key;
      expect([await channel.edit(theirs, "mine now"), await channel.remove(theirs)]).toEqual([false, false]);
    });

    it("shows reactions at once, yours and other people's, until the message is deleted", async () => {
      const setup = await setUp();
      const { channel } = await open(setup);
      const me = setup.source.viewerId;
      await setup.otherPosts("who's in?");
      await expect.poll(() => bodies(channel.getView()).at(-1)).toBe("who's in?");
      const { key } = channel.getView().messages.at(-1)!;
      const message = () => channel.getView().messages.find((item) => item.key === key)!;

      const reacting = channel.react(key, "🔥", true);
      expect(message().reactions).toEqual([{ emoji: "🔥", by: [me] }]);
      expect(await reacting).toBe(true);
      await setup.otherReacts("who's in?", "🔥");
      await setup.otherReacts("who's in?", "👍");
      await expect.poll(() => message().reactions?.length).toBe(2);
      expect(message()).toMatchObject({
        edited: false,
        reactions: [
          { emoji: "🔥", by: [me, "ann"] },
          { emoji: "👍", by: ["ann"] },
        ],
      });
      // The last press wins, however quickly they follow each other.
      const presses = [false, true, false].map((on) => channel.react(key, "🔥", on));
      expect(await Promise.all(presses)).toEqual([true, true, true]);
      setup.resync();
      await setup.otherPosts("later");
      await expect.poll(() => bodies(channel.getView()).at(-1)).toBe("later");
      expect(message().reactions?.[0]).toEqual({ emoji: "🔥", by: ["ann"] });

      channel.send("mine");
      await expect.poll(() => channel.getView().messages.at(-1)?.state).toBe("sent");
      const own = channel.getView().messages.at(-1)!.key;
      expect(await channel.react(own, "👍", true)).toBe(true);
      expect(channel.getView().messages.at(-1)).toMatchObject({ key: own, reactions: [{ emoji: "👍", by: [me] }] });
      expect(await channel.edit(own, "mine, better")).toBe(true);
      expect(channel.getView().messages.at(-1)!.reactions).toHaveLength(1);
      expect(await channel.remove(own)).toBe(true);
      expect(channel.getView().messages.at(-1)!.reactions ?? []).toEqual([]);
      expect(await channel.react(own, "👍", true)).toBe(false);
    });

    it("counts a mention of the viewer apart, and not one of someone else", async () => {
      const setup = await setUp();
      const unread = await count(setup);
      const mentions = () => setup.source.unread.getCounts().get(setup.channelId)?.mentions;
      await setup.otherPosts("for <@ben>");
      await expect.poll(unread).toBe(1);
      expect(mentions()).toBe(0);
      await setup.otherPosts(`for <@${setup.source.viewerId}>, yes <@${setup.source.viewerId}>`);
      await expect.poll(mentions).toBe(1);
      expect(unread()).toBe(2);
      await setup.readElsewhere();
      await expect.poll(unread).toBe(0);
    });

    /** The viewer asks something, and has the channel open. */
    async function ask(setup: ContractSetup, body = "anyone in?") {
      const { channel } = await open(setup);
      channel.send(body);
      await expect.poll(() => channel.getView().messages.at(-1)?.state).toBe("sent");
      const question = () => channel.getView().messages.find((message) => message.body === body)!;
      return { channel, question, id: question().id! };
    }
    async function openThread(setup: ContractSetup, threadId: string) {
      const thread = setup.source.thread(setup.channelId, threadId);
      const stop = thread.subscribe(() => {});
      onTestFinished(stop);
      await expect.poll(() => thread.getView().status).not.toBe("loading");
      return { thread, stop, replies: () => thread.getView().messages.slice(1) };
    }

    it("keeps replies out of the channel, and says on their parent how many there are", async () => {
      const setup = await setUp();
      const { channel, question, id } = await ask(setup);
      const before = channel.getView().messages.length;
      expect(question().thread).toBeUndefined();
      await setup.otherReplies("anyone in?", "me");
      await expect.poll(() => question().thread).toMatchObject({ count: 1, authorIds: ["ann"] });
      await setup.otherReplies("anyone in?", "and Ben", { silently: true });
      expect(question().thread?.count).toBe(1);
      setup.resync();
      await expect.poll(() => question().thread?.count).toBe(2);
      await setup.otherPosts("after them");
      await expect.poll(() => bodies(channel.getView()).at(-1)).toBe("after them");
      expect(channel.getView().messages).toHaveLength(before + 1);

      const { thread } = await openThread(setup, id);
      expect(thread.getView()).toMatchObject({ status: "ready", count: 2 });
      expect(thread.getView().messages.map(({ body }) => body)).toEqual(["anyone in?", "me", "and Ben"]);
    });

    it("counts replies apart from the channel, and only opening the thread clears them", async () => {
      const setup = await setUp();
      const { unread } = setup.source;
      await count(setup);
      const { channel, id } = await ask(setup);
      channel.looked(true);
      await setup.otherReplies("anyone in?", `<@${setup.source.viewerId}> yes`);
      await setup.otherReplies("anyone in?", "me too");
      const counts = () => unread.getCounts().get(setup.channelId);
      await expect.poll(counts).toEqual({ count: 0, mentions: 1, replies: 2 });
      expect(unread.getThreads().get(id)).toMatchObject({ count: 2, mentions: 1 });
      channel.looked(true);
      setup.resync();
      await setup.otherPosts("something else");
      await expect.poll(counts).toEqual({ count: 1, mentions: 1, replies: 2 });
      channel.looked(true);
      expect(counts()).toEqual({ count: 0, mentions: 1, replies: 2 });

      const { thread } = await openThread(setup, id);
      expect(thread.getView().unread).toBe(2);
      expect(thread.getView().newFrom).toEqual({ key: thread.getView().messages[1]!.key, count: 2 });
      thread.looked(true);
      expect(thread.getView().unread).toBe(0);
      expect(counts()).toBeUndefined();
      await setup.otherReplies("anyone in?", "one more");
      await expect.poll(counts).toEqual({ count: 0, mentions: 0, replies: 1 });
      await expect.poll(() => thread.getView().messages.at(-1)?.body).toBe("one more");
    });

    /** It doesn't read again at every hint. */
    const SOON = { timeout: 5_000 };
    /** Activity as it is on screen, without what was there before. */
    async function watchActivity({ source, channelId }: ContractSetup) {
      const { activity, unread } = source;
      onTestFinished(unread.subscribe(() => {}));
      onTestFinished(activity.subscribe(() => {}));
      await expect.poll(() => activity.getView().status).toBe("ready");
      const before = new Set(activity.getView().items.map(({ id }) => id));
      const items = () =>
        activity.getView().items.filter((item) => item.channelId === channelId && !before.has(item.id));
      return () => items().map((item) => ("row" in item ? [item.kind, item.row.body, item.isNew] : [item.kind]));
    }

    it("lists mentions and replies in their threads, the newest first, and new until they are read there", async () => {
      const setup = await setUp();
      const { unread, viewerId } = setup.source;
      await count(setup);
      const { channel, id } = await ask(setup);
      channel.looked(true);
      const activity = await watchActivity(setup);
      const mention = `<@${viewerId}> hello`;
      await setup.otherPosts("not about you");
      await setup.otherPosts(mention);
      await setup.otherReplies("anyone in?", "me");
      await expect.poll(activity, SOON).toEqual([
        ["reply", "me", true],
        ["mention", mention, true],
      ]);
      expect(unread.getActivity()).toBe(2);
      channel.looked(true);
      await expect.poll(activity, SOON).toEqual([
        ["reply", "me", true],
        ["mention", mention, false],
      ]);
      const { thread } = await openThread(setup, id);
      thread.looked(true);
      await expect.poll(activity, SOON).toEqual([
        ["reply", "me", false],
        ["mention", mention, false],
      ]);
      expect(unread.getActivity()).toBe(0);
    }, 20_000);

    it("keeps replies in a muted channel out of Activity for good, but not a mention", async () => {
      const setup = await setUp();
      const { clubs, unread, viewerId } = setup.source;
      await count(setup);
      await ask(setup);
      const activity = await watchActivity(setup);
      expect(await clubs.setLevel(setup.channelId, "muted")).toBe(true);
      await setup.otherReplies("anyone in?", "me");
      await setup.otherReplies("anyone in?", `<@${viewerId}> and you?`);
      await expect.poll(activity, SOON).toEqual([["mention", `<@${viewerId}> and you?`, true]]);
      expect(await clubs.setLevel(setup.channelId, "everything")).toBe(true);
      setup.resync();
      await expect.poll(() => unread.getCounts().get(setup.channelId)?.replies).toBe(2);
      expect(activity()).toHaveLength(1);
      expect(unread.getActivity()).toBe(1);
    }, 20_000);

    it("loads Activity 30 at a time", async () => {
      const setup = await setUp();
      const { activity } = setup.source;
      for (let i = 1; i <= ACTIVITY_PAGE + 5; i++)
        await setup.otherPosts(`<@${setup.source.viewerId}> ${i}`, { silently: true });
      const shown = await watchActivity(setup);
      expect(shown()).toEqual([]);
      expect(activity.getView().items).toHaveLength(ACTIVITY_PAGE);
      expect(activity.getView().hasMore).toBe(true);
      activity.loadMore();
      expect(activity.getView().more).toBe("loading");
      await expect.poll(() => activity.getView().hasMore).toBe(false);
      const { items } = activity.getView();
      expect(items.length).toBeGreaterThanOrEqual(ACTIVITY_PAGE + 5);
      expect(new Set(items.map(({ id }) => id)).size).toBe(items.length);
      expect(items[0]).toMatchObject({ row: { body: `<@${setup.source.viewerId}> ${ACTIVITY_PAGE + 5}` } });
    }, 20_000);

    it("takes everything of a channel they leave out of Activity at once, and coming back doesn't restore it", async () => {
      const setup = await setUp();
      const { activity, clubs, viewerId } = setup.source;
      await setup.otherPosts(`<@${viewerId}> before`);
      onTestFinished(setup.source.unread.subscribe(() => {}));
      onTestFinished(activity.subscribe(() => {}));
      const here = () => activity.getView().items.filter(({ channelId }) => channelId === setup.channelId).length;
      await expect.poll(here, SOON).toBeGreaterThan(0);
      expect(await clubs.removeFromChannel(setup.channelId, viewerId)).toBeTruthy();
      expect(here()).toBe(0);
      expect(await clubs.addToChannel(setup.channelId, viewerId)).toBeTruthy();
      await setup.otherPosts(`<@${viewerId}> after`);
      await expect.poll(here, SOON).toBe(1);
    }, 20_000);

    it("clears a thread that was read on another device, but not the channel with it", async () => {
      const setup = await setUp();
      const { unread } = setup.source;
      await count(setup);
      const { channel, id } = await ask(setup);
      channel.looked(true);
      await setup.otherReplies("anyone in?", "me");
      await setup.otherPosts("something else");
      const counts = () => unread.getCounts().get(setup.channelId);
      await expect.poll(counts).toEqual({ count: 1, mentions: 0, replies: 1 });
      const { thread } = await openThread(setup, id);
      expect(thread.getView().unread).toBe(1);
      await setup.readThreadElsewhere("anyone in?");
      await expect.poll(counts).toEqual({ count: 1, mentions: 0 });
      expect(thread.getView().unread).toBe(0);
    });

    it("doesn't bother someone who isn't in the thread", async () => {
      const setup = await setUp();
      const unread = await count(setup);
      const { channel } = await open(setup);
      await setup.otherPosts("not for you");
      await setup.otherReplies("not for you", "indeed");
      const parent = () => channel.getView().messages.find(({ body }) => body === "not for you");
      await expect.poll(() => parent()?.thread?.count).toBe(1);
      await expect.poll(unread).toBe(1);
      expect(setup.source.unread.getThreads().size).toBe(0);
      expect(setup.source.unread.getCounts().get(setup.channelId)).toEqual({ count: 1, mentions: 0 });
      const { thread } = await openThread(setup, parent()!.id!);
      expect(thread.getView()).toMatchObject({ unread: 0, newFrom: null });
      await setup.otherReplies("not for you", "still not");
      await expect.poll(() => thread.getView().unread).toBe(1);
      thread.looked(true);
      expect(thread.getView().unread).toBe(0);
    });

    it("keeps a thread below a deleted message, and shows a reaction to a reply", async () => {
      const setup = await setUp();
      const { channel, id } = await ask(setup);
      const { key } = channel.getView().messages.at(-1)!;
      await setup.otherReplies("anyone in?", "me");
      const { thread, replies } = await openThread(setup, id);
      await expect.poll(() => replies().length).toBe(1);
      await setup.otherReacts("me", "🔥");
      await expect.poll(() => replies()[0]!.reactions).toEqual([{ emoji: "🔥", by: ["ann"] }]);
      expect(await channel.remove(key)).toBe(true);
      await expect.poll(() => thread.getView().messages[0]).toMatchObject({ deleted: true, body: "" });
      expect(channel.getView().messages.find((item) => item.key === key)).toMatchObject({
        deleted: true,
        thread: { count: 1 },
      });
      expect(replies()[0]).toMatchObject({ body: "me" });
    });

    it("has no thread for a reply, for something deleted that nobody answered, or in another channel", async () => {
      const setup = await setUp();
      const { channel, id } = await ask(setup);
      await setup.otherReplies("anyone in?", "me");
      const { replies } = await openThread(setup, id);
      await expect.poll(() => replies().length).toBe(1);
      channel.send("never mind");
      await expect.poll(() => channel.getView().messages.at(-1)?.state).toBe("sent");
      const gone = channel.getView().messages.at(-1)!;
      await channel.remove(gone.key);
      for (const nothing of [replies()[0]!.id!, gone.id!, "no-such-message"]) {
        const { thread } = await openThread(setup, nothing);
        expect(thread.getView()).toMatchObject({ status: "no-access", messages: [] });
      }
      const elsewhere = setup.source.thread(setup.forbiddenId, id);
      onTestFinished(elsewhere.subscribe(() => {}));
      await expect.poll(() => elsewhere.getView().status).toBe("no-access");
    });

    it("loads pages of the channel's own messages, however busy a thread in between was", async () => {
      const setup = await setUp();
      await setup.otherPosts("the busy one");
      for (let i = 1; i < PAGE_SIZE; i++) await setup.otherPosts(`before ${i}`, { silently: true });
      for (let i = 0; i < 30; i++) await setup.otherReplies("the busy one", `reply ${i}`, { silently: true });
      for (let i = 1; i <= PAGE_SIZE; i++) await setup.otherPosts(`after ${i}`, { silently: true });
      await setup.readElsewhere();
      const { channel } = await open(setup);
      expect(bodies(channel.getView())[0]).toBe("after 1");
      expect(channel.getView().messages).toHaveLength(PAGE_SIZE);
      channel.loadOlder();
      await expect.poll(() => bodies(channel.getView())[0]).toBe("the busy one");
      expect(channel.getView().messages).toHaveLength(PAGE_SIZE * 2);
      expect(channel.getView().messages[0]!.thread?.count).toBe(30);
    });

    it("goes on past a thread that fills whole pages", async () => {
      const setup = await setUp();
      await setup.otherPosts("the busiest one");
      for (let i = 0; i <= MAX_PAGE; i++) await setup.otherReplies("the busiest one", `reply ${i}`, { silently: true });
      await setup.readElsewhere();
      const { channel } = await open(setup);
      await expect.poll(() => bodies(channel.getView()).at(-1)).toBe("the busiest one");
      expect(channel.getView().messages.at(-1)!.thread?.count).toBe(MAX_PAGE + 1);
      const { thread, replies } = await openThread(setup, channel.getView().messages.at(-1)!.id!);
      expect(thread.getView()).toMatchObject({ count: MAX_PAGE, hasEarlier: true });
      expect(replies()[0]!.body).toBe("reply 1");
    });

    it("sends a reply to the thread only, and lets you into it", async () => {
      const setup = await setUp();
      const { channel } = await open(setup);
      await setup.otherPosts("what time?");
      const parent = () => channel.getView().messages.find(({ body }) => body === "what time?");
      await expect.poll(parent).toBeDefined();
      const before = channel.getView().messages.length;
      const { thread, replies } = await openThread(setup, parent()!.id!);
      thread.send("  seven  ");
      expect(replies()).toMatchObject([{ body: "seven", state: "sending", authorId: setup.source.viewerId }]);
      const { key } = replies()[0]!;
      await expect.poll(() => replies()).toMatchObject([{ key, body: "seven", state: "sent" }]);
      expect(channel.getView().messages).toHaveLength(before);
      await expect.poll(() => parent()?.thread).toMatchObject({ count: 1, authorIds: [setup.source.viewerId] });
      setup.resync();
      await setup.otherReplies("what time?", "thanks");
      await expect.poll(() => replies().map(({ body }) => body)).toEqual(["seven", "thanks"]);
      expect(replies()[0]!.key).toBe(key);
      await expect.poll(() => setup.source.unread.getCounts().get(setup.channelId)?.replies ?? 0).toBeLessThan(2);
    });

    it("edits, deletes and reacts in a thread, and the channel only learns the count", async () => {
      const setup = await setUp();
      const { channel, question, id } = await ask(setup);
      const { thread, replies } = await openThread(setup, id);
      thread.send("me");
      await expect.poll(() => replies()[0]?.state).toBe("sent");
      const { key } = replies()[0]!;
      expect(await thread.edit(key, "me too")).toBe(true);
      expect(replies()[0]).toMatchObject({ body: "me too", edited: true });
      expect(await thread.react(key, "🔥", true)).toBe(true);
      expect(replies()[0]!.reactions).toEqual([{ emoji: "🔥", by: [setup.source.viewerId] }]);
      setup.resync();
      await setup.otherPosts("meanwhile");
      await expect.poll(() => bodies(channel.getView()).at(-1)).toBe("meanwhile");
      expect(JSON.stringify(channel.getView())).not.toContain("me too");
      expect(replies()[0]).toMatchObject({ body: "me too", reactions: [{ emoji: "🔥" }] });
      // The first message is in both.
      expect(await thread.edit(question().key, "anyone at all?")).toBe(true);
      await expect.poll(() => bodies(channel.getView())).toContain("anyone at all?");
      expect(await thread.remove(key)).toBe(true);
      expect(replies()[0]).toMatchObject({ deleted: true, body: "" });
      await expect.poll(() => channel.getView().messages.find((item) => item.id === id)?.thread).toBeUndefined();
    });

    it("never counts your own messages", async () => {
      const setup = await setUp();
      const unread = await count(setup);
      const { channel } = await open(setup);
      channel.send("mine");
      await expect.poll(() => channel.getView().messages.at(-1)?.state).toBe("sent");
      channel.looked(false);
      await setup.otherPosts("theirs");
      await expect.poll(unread).toBe(1);
      expect(channel.getView().unread).toBe(1);
    });

    it("clears what was read on another device, also in the open channel", async () => {
      const setup = await setUp();
      const unread = await count(setup);
      const { channel } = await open(setup);
      await setup.otherPosts("seen on my phone");
      await expect.poll(unread).toBe(1);
      await expect.poll(() => channel.getView().unread).toBe(1);
      await setup.readElsewhere();
      await expect.poll(unread).toBe(0);
      expect(channel.getView().unread).toBe(0);
    });

    it("moves the new line to what came in while they were away", async () => {
      const setup = await setUp();
      await count(setup);
      const { channel } = await open(setup);
      channel.looked(true);
      expect(channel.getView().newFrom).toBeNull();
      for (const body of ["first batch", "second batch"]) {
        await setup.otherPosts(body);
        await expect.poll(() => bodies(channel.getView()).at(-1)).toBe(body);
        channel.looked(false);
        const { newFrom, messages } = channel.getView();
        expect(messages.find(({ key }) => key === newFrom?.key)?.body).toBe(body);
        channel.looked(true);
      }
    });

    it("starts at the newest messages when a lot is new, and can go back to the first of them", async () => {
      const setup = await setUp();
      await setup.readElsewhere();
      for (let i = 1; i <= MAX_NEW_LOADED + 1; i++) await setup.otherPosts(`message ${i}`, { silently: true });
      const { channel } = await open(setup);
      expect(channel.getView().messages).toHaveLength(PAGE_SIZE);
      expect(channel.getView().newFrom).toEqual({ key: null, count: COUNT_LIMIT });
      channel.looked(true);

      channel.loadNew();
      await expect.poll(() => channel.getView().newFrom?.key).toBeTruthy();
      const { newFrom, messages } = channel.getView();
      expect(messages.find(({ key }) => key === newFrom!.key)?.body).toBe("message 1");
      expect(new Set(messages.map(({ key }) => key)).size).toBe(messages.length);
    });

    it("keeps every message once when both sides post at the same time", async () => {
      const setup = await setUp();
      const { channel } = await open(setup);
      for (let i = 0; i < 5; i++) {
        channel.send(`mine ${i}`);
        await setup.otherPosts(`theirs ${i}`);
      }
      const wanted = [0, 1, 2, 3, 4].flatMap((i) => [`mine ${i}`, `theirs ${i}`]).toSorted();
      const settled = () => {
        const { messages } = channel.getView();
        return messages.every(({ state }) => state === "sent") ? messages.map(({ body }) => body) : [];
      };
      await expect
        .poll(() =>
          settled()
            .filter((body) => /^(mine|theirs) \d$/.test(body))
            .toSorted(),
        )
        .toEqual(wanted);
    });

    it("starts a club, and makes, changes, leaves and deletes channels in it", async () => {
      const { source } = await setUp();
      const { clubs } = source;
      const details = { name: "Chess", description: "", crest: "dice", colorPair: "plum" };
      const entry = await clubs.create(details);
      if (!entry || !("clubId" in entry)) throw new Error("No club");
      const club = () => clubs.getHome().clubs.find(({ id }) => id === entry.clubId)!;
      const names = () => club().channels.map(({ name }) => name);
      expect(club()).toMatchObject({ ...details, role: "owner", ownerId: source.viewerId });
      expect(names()).toEqual(["general"]);

      const make = async (name: string, isPrivate: boolean) => {
        const made = await clubs.createChannel(entry.clubId, { name, topic: "", isPrivate });
        return made && "channelId" in made ? made.channelId : made;
      };
      const [open, secret] = [
        (await make("open-games", false)) as string,
        (await make("secret-games", true)) as string,
      ];
      expect(await make("open-games", false)).toEqual({ refusal: "name-taken" });
      expect(names()).toEqual(["general", "open-games", "secret-games"]);
      expect(await clubs.editChannel(open, { name: "general", topic: "" })).toEqual({ refusal: "name-taken" });
      await clubs.editChannel(open, { name: "blitz", topic: "Fast ones" });
      expect(club().channels[1]).toMatchObject({ name: "blitz", topic: "Fast ones", isPrivate: false });

      // A public channel can be joined again. A private one nobody is in any more is gone.
      for (const id of [open, secret]) await clubs.removeFromChannel(id, source.viewerId);
      expect(names()).toEqual(["general"]);
      expect(club().unjoined).toMatchObject([{ id: open, name: "blitz", members: 0 }]);
      expect(await clubs.addToChannel(secret, source.viewerId)).toBeNull();
      expect(await clubs.addToChannel(open, source.viewerId)).toHaveProperty("channelId", open);
      expect(names()).toEqual(["general", "blitz"]);

      expect(await clubs.deleteChannel(club().channels[0]!.id)).toBeNull();
      expect(await clubs.deleteChannel(open)).toHaveProperty("channelId", open);
      expect(names()).toEqual(["general"]);
      expect(club().unjoined).toEqual([]);
    });

    const inDays = (days: number, timeZone = "Europe/London"): MeetupDetails => {
      const startsLocal = `${wallTime(Date.now() + days * 24 * 60 * 60 * 1000, timeZone).slice(0, 10)}T19:00`;
      return { title: "Canal loop", place: "Brindley Bridge", measure: "8.2 km", startsLocal, timeZone };
    };

    it("plans, changes and cancels a meet-up, one at a time", async () => {
      const { source, channelId } = await setUp();
      const { clubs, viewerId } = source;
      const meetup = () =>
        clubs
          .getHome()
          .clubs.flatMap(({ channels }) => channels.filter(isOpen))
          .find(({ id }) => id === channelId)!.meetup;
      expect(meetup()).toBeUndefined();
      const refused = async (details: MeetupDetails) => clubs.planMeetup(channelId, details);
      expect(await refused(inDays(-1))).toEqual({ refusal: "in-the-past" });
      expect(await refused(inDays(400))).toEqual({ refusal: "too-far-ahead" });
      expect(meetup()).toBeUndefined();

      const details = inDays(3);
      expect(await clubs.planMeetup(channelId, details)).toHaveProperty("channelId", channelId);
      const { id } = meetup()!;
      expect(meetup()).toMatchObject({ ...details, organizerId: viewerId, goingIds: [viewerId], canceledReason: null });
      expect(Date.parse(meetup()!.startsAt)).toBe(momentOf(details.startsLocal, details.timeZone));
      expect(await refused(inDays(4))).toEqual({ refusal: "already-planned" });

      const moved = inDays(5, "Asia/Tokyo");
      expect(await clubs.editMeetup(id, moved)).toHaveProperty("channelId", channelId);
      expect(meetup()).toMatchObject({ id, ...moved, goingIds: [viewerId] });
      expect(Date.parse(meetup()!.startsAt)).toBe(momentOf(moved.startsLocal, "Asia/Tokyo"));
      expect(await clubs.editMeetup(id, inDays(-1))).toEqual({ refusal: "in-the-past" });
      expect(await clubs.editMeetup("no-such-meetup", moved)).toBeNull();

      expect(await clubs.cancelMeetup(id, "Storm")).toHaveProperty("channelId", channelId);
      expect(meetup()).toMatchObject({ id, canceledReason: "Storm" });
      expect(await clubs.cancelMeetup(id, "Again")).toEqual({ refusal: "canceled" });
      expect(await clubs.editMeetup(id, moved)).toEqual({ refusal: "canceled" });
      await clubs.planMeetup(channelId, details);
      expect(meetup()!.id).not.toBe(id);
    });

    it("shows the viewer's own answer at once, and keeps it", async () => {
      const { source, channelId } = await setUp();
      const { clubs, viewerId } = source;
      const meetup = () =>
        clubs
          .getHome()
          .clubs.flatMap(({ channels }) => channels.filter(isOpen))
          .find(({ id }) => id === channelId)!.meetup!;
      await clubs.planMeetup(channelId, inDays(3));
      const { id } = meetup();
      const leaving = clubs.setGoing(id, false);
      expect(meetup().goingIds).toEqual([]);
      expect(await leaving).toHaveProperty("channelId", channelId);
      expect(meetup()).toMatchObject({ goingIds: [], rev: 1 });
      // Pressed twice, quickly.
      await Promise.all([clubs.setGoing(id, true), clubs.setGoing(id, false)]);
      expect(meetup().goingIds).toEqual([]);
      await clubs.setGoing(id, true);
      expect(meetup().goingIds).toEqual([viewerId]);
      await clubs.cancelMeetup(id, "Storm");
      expect(await clubs.setGoing(id, false)).toEqual({ refusal: "canceled" });
      expect(meetup().goingIds).toEqual([viewerId]);
      expect(await clubs.setGoing("no-such-meetup", true)).toBeNull();
    });

    it("plans nothing in a channel the viewer isn't in", async () => {
      const { source, forbiddenId } = await setUp();
      expect(await source.clubs.planMeetup(forbiddenId, inDays(3))).toBeNull();
    });

    it("shows a meet-up that someone else plans, and only they may change it", async () => {
      const setup = await setUp();
      if (!setup.otherPlans) return;
      const { clubs, unread } = setup.source;
      onTestFinished(unread.subscribe(() => {}));
      await setup.otherPlans(inDays(3));
      const planned = () =>
        clubs.getHome().clubs.flatMap(({ channels }) => channels.filter(isOpen).flatMap(({ meetup }) => meetup ?? []));
      await expect.poll(() => planned().length).toBe(1);
      expect(planned()[0]).toMatchObject({ organizerId: "ann", goingIds: ["ann"] });
      expect(await clubs.editMeetup(planned()[0]!.id, inDays(4))).toBeNull();
      expect(await clubs.cancelMeetup(planned()[0]!.id, "No")).toBeNull();
      expect(planned()[0]).toMatchObject({ canceledReason: null, rev: 0 });
    });

    /** As the page has them now. */
    const settingsOf = ({ source, channelId }: ContractSetup) => {
      const { clubs, quietHours } = source.clubs.getHome();
      const club = clubs.find(({ channels }) => channels.some(({ id }) => id === channelId))!;
      return { clubId: club.id, level: levelOf(club, channelId), isMuted: club.isMuted ?? false, quietHours };
    };
    const levelOf = ({ channels }: Club, channelId: string) =>
      channels.filter(isOpen).find(({ id }) => id === channelId)!.level ?? "everything";

    it("changes a channel's level at once, and the last of several quick changes counts", async () => {
      const setup = await setUp();
      const { clubs } = setup.source;
      const changing = clubs.setLevel(setup.channelId, "mentions");
      expect(settingsOf(setup).level).toBe("mentions");
      const last = clubs.setLevel(setup.channelId, "muted");
      expect(settingsOf(setup).level).toBe("muted");
      expect(await Promise.all([changing, last])).toEqual([true, true]);
      expect(settingsOf(setup).level).toBe("muted");
      expect(await clubs.setLevel(setup.channelId, "everything")).toBe(true);
      expect(settingsOf(setup).level).toBe("everything");
    });

    it("starts at everything again in a channel they come back to", async () => {
      const setup = await setUp();
      const { clubs, viewerId } = setup.source;
      await clubs.setLevel(setup.channelId, "muted");
      await clubs.removeFromChannel(setup.channelId, viewerId);
      await clubs.addToChannel(setup.channelId, viewerId);
      expect(settingsOf(setup).level).toBe("everything");
    });

    it("mutes a club and not its channels one by one, and sets quiet hours", async () => {
      const setup = await setUp();
      const { clubs } = setup.source;
      const muting = clubs.setClubMuted(settingsOf(setup).clubId, true);
      expect(settingsOf(setup)).toMatchObject({ isMuted: true, level: "everything" });
      expect(await muting).toBe(true);
      expect(settingsOf(setup)).toMatchObject({ isMuted: true, level: "everything" });
      await clubs.setClubMuted(settingsOf(setup).clubId, false);
      expect(settingsOf(setup).isMuted).toBe(false);

      const hours = { starts: "22:00", ends: "08:30", timeZone: "Asia/Tokyo" };
      expect(await clubs.setQuietHours(hours)).toBe(true);
      expect(settingsOf(setup).quietHours).toEqual(hours);
      expect(await clubs.setQuietHours(null)).toBe(true);
      expect(settingsOf(setup).quietHours).toBeUndefined();
    });

    it("changes nothing where they aren't, and knows of nobody's quiet hours", async () => {
      const setup = await setUp();
      const { clubs } = setup.source;
      const before = clubs.getHome().clubs;
      expect(await clubs.setLevel(setup.forbiddenId, "muted")).toBe(false);
      expect(await clubs.setClubMuted("no-such-club", true)).toBe(false);
      expect(clubs.getHome().clubs).toEqual(before);
      expect(await clubs.fetchQuietUntil("ann")).toBeNull();
    });

    it("follows a change made on another device", async () => {
      const setup = await setUp();
      if (!setup.mutesElsewhere) return;
      onTestFinished(setup.source.unread.subscribe(() => {}));
      await setup.mutesElsewhere();
      await expect.poll(() => settingsOf(setup).level).toBe("muted");
    });

    /** Searches the viewer's first club, and waits for the answer. */
    async function find({ source }: ContractSetup, text: string) {
      const { search } = source;
      const stop = search.subscribe(() => {});
      onTestFinished(stop);
      search.look(source.clubs.getHome().clubs[0]!.id, text);
      await expect.poll(() => search.getView().status).toBe("ready");
      return search.getView().hits.map(({ row }) => row.body);
    }

    it("finds the messages in which every word starts a word, the newest first", async () => {
      const setup = await setUp();
      await setup.otherPosts("Running late, sorry", { silently: true });
      await setup.otherPosts("who RUNS on Friday? Not in the tunnel.", { silently: true });
      expect(await find(setup, "run")).toEqual(["who RUNS on Friday? Not in the tunnel.", "Running late, sorry"]);
      expect(await find(setup, "fri run")).toEqual(["who RUNS on Friday? Not in the tunnel."]);
      expect(await find(setup, "unning")).toEqual([]);
      expect(await find(setup, "run nothing")).toEqual([]);
      // Nothing in it means anything but itself.
      expect(await find(setup, "late' | 'friday:* & !(")).toEqual([]);
      setup.source.search.look("run", " ?! ");
      expect(setup.source.search.getView()).toMatchObject({ status: "idle", hits: [] });
      expect(await find(setup, "sorry")).toHaveLength(1);
      setup.source.search.look("no-such-club", "sorry");
      await expect.poll(() => setup.source.search.getView()).toMatchObject({ status: "ready", hits: [] });
    });

    it("finds a page at a time, without repeating or skipping any", async () => {
      const setup = await setUp();
      const bodies = Array.from({ length: SEARCH_PAGE + 5 }, (_, i) => `parkrun ${i}`);
      for (const body of bodies) await setup.otherPosts(body, { silently: true });
      expect(await find(setup, "parkrun")).toEqual(bodies.toReversed().slice(0, SEARCH_PAGE));
      const { search } = setup.source;
      expect(search.getView().hasMore).toBe(true);
      search.loadMore();
      search.loadMore();
      await expect.poll(() => search.getView().more).toBe("idle");
      expect(search.getView().hits.map(({ row }) => row.body)).toEqual(bodies.toReversed());
      expect(search.getView().hasMore).toBe(false);
    });

    it("finds a mention by the name it shows, never by its token or a name they can't see", async () => {
      const setup = await setUp();
      const { channelId, forbiddenId } = setup;
      await setup.otherPosts("ask <@ann> about it", { silently: true });
      await setup.otherPosts(`moved to <#${channelId}>`, { silently: true });
      await setup.otherPosts(`no, to <#${forbiddenId}>`, { silently: true });
      await setup.otherPosts("and <@gone-1> knows", { silently: true });
      expect(await find(setup, "ann ask")).toEqual(["ask <@ann> about it"]);
      expect(await find(setup, "open moved")).toEqual([`moved to <#${channelId}>`]);
      for (const secret of [forbiddenId, "gone"]) expect(await find(setup, secret)).toEqual([]);
      expect(await find(setup, "no to")).toHaveLength(1);
    });

    it("finds replies as what they are, and nothing that was deleted", async () => {
      const setup = await setUp();
      const { channel, question, id } = await ask(setup, "any umbrellas?");
      const { key } = question();
      await setup.otherReplies("any umbrellas?", "one umbrella here");
      expect(await find(setup, "umbrella")).toEqual(["one umbrella here", "any umbrellas?"]);
      expect(setup.source.search.getView().hits).toMatchObject([
        { channelId: setup.channelId, row: { parentId: id } },
        { channelId: setup.channelId, row: { id } },
      ]);
      expect(await channel.edit(key, "any raincoats?")).toBe(true);
      expect(await find(setup, "umbrella")).toEqual(["one umbrella here"]);
      expect(await channel.remove(key)).toBe(true);
      expect(await find(setup, "raincoat")).toEqual([]);
    });

    async function openWindow(setup: ContractSetup, messageId: string, threadId?: string) {
      const window = setup.source.window(setup.channelId, messageId, threadId);
      onTestFinished(window.subscribe(() => {}));
      await expect.poll(() => window.getView().status).not.toBe("loading");
      return { window, texts: () => window.getView().messages.map(({ body }) => body) };
    }
    const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => `message ${from + i}`);

    it("opens an old message among its neighbors, and leaves the channel and what was read as they were", async () => {
      const setup = await setUp();
      const unread = await count(setup);
      for (let i = 1; i <= 160; i++) await setup.otherPosts(`message ${i}`, { silently: true });
      setup.resync();
      await expect.poll(unread).toBe(COUNT_LIMIT);
      await find(setup, "message 60");
      const { id } = setup.source.search.getView().hits[0]!.row;
      const { channel } = await open(setup);
      const before = channel.getView();

      const { window, texts } = await openWindow(setup, id);
      expect(texts()).toEqual(range(60 - WINDOW_SIDE, 60 + WINDOW_SIDE));
      expect(window.getView()).toMatchObject({ older: "more", newer: "more", target: id });
      window.loadNewer();
      expect(window.getView().newer).toBe("loading");
      await expect.poll(() => texts().at(-1)).toBe(`message ${60 + WINDOW_SIDE + PAGE_SIZE}`);
      window.loadOlder();
      await expect.poll(() => window.getView().older).toBe("none");
      window.loadNewer();
      await expect.poll(() => window.getView().newer).toBe("none");
      expect(texts().slice(-160)).toEqual(range(1, 160));
      expect(new Set(texts()).size).toBe(texts().length);

      expect(channel.getView().messages).toEqual(before.messages);
      expect(channel.getView().unread).toBe(before.unread);
      expect(unread()).toBe(COUNT_LIMIT);
      // At the end it goes on with what comes in.
      await setup.otherPosts("just now");
      await expect.poll(() => texts().at(-1)).toBe("just now");
    });

    it("changes a message in the window like anywhere else, and says what its thread adds up to", async () => {
      const setup = await setUp();
      const { channel, id } = await ask(setup);
      await setup.otherReplies("anyone in?", "me");
      const { window } = await openWindow(setup, id);
      const target = () => window.getView().messages.find((message) => message.id === id)!;
      expect(target()).toMatchObject({ body: "anyone in?", thread: { count: 1, authorIds: ["ann"] } });
      expect(window.getView().target).toBe(target().key);
      await setup.otherReplies("anyone in?", "and Ben");
      await expect.poll(() => target().thread?.count).toBe(2);
      expect(await window.edit(target().key, "anyone at all?")).toBe(true);
      expect(target()).toMatchObject({ body: "anyone at all?", thread: { count: 2 } });
      expect(bodies(channel.getView())).toContain("anyone at all?");
      await setup.otherReacts("anyone at all?", "🔥");
      await expect.poll(() => target().reactions).toEqual([{ emoji: "🔥", by: ["ann"] }]);
    });

    it("opens a reply in its thread, and only there", async () => {
      const setup = await setUp();
      const { id } = await ask(setup);
      for (let i = 1; i <= 40; i++) await setup.otherReplies("anyone in?", `message ${i}`, { silently: true });
      await find(setup, "message 40");
      const { row } = setup.source.search.getView().hits[0]!;
      const { window, texts } = await openWindow(setup, row.id, id);
      expect(texts()).toEqual(range(40 - WINDOW_SIDE, 40));
      window.loadOlder();
      await expect.poll(() => window.getView().older).toBe("none");
      expect(texts()).toEqual(["anyone in?", ...range(1, 40)]);
      expect((await openWindow(setup, row.id)).window.getView().status).toBe("missing");
      expect((await openWindow(setup, id, row.id)).window.getView().status).toBe("missing");
    });

    it("says the same of a message that is deleted, somewhere else or was never there", async () => {
      const setup = await setUp();
      const { channel, question, id } = await ask(setup);
      await setup.otherReplies("anyone in?", "me");
      await channel.remove(question().key);
      const elsewhere = setup.source.window(setup.forbiddenId, id);
      onTestFinished(elsewhere.subscribe(() => {}));
      await expect.poll(() => elsewhere.getView().status).not.toBe("loading");
      const views = [
        elsewhere.getView(),
        (await openWindow(setup, id)).window.getView(),
        (await openWindow(setup, "no-such-message")).window.getView(),
      ];
      const missing = { status: "missing", messages: [], target: null, older: "none", newer: "none" };
      expect(views).toEqual([missing, missing, missing]);
    });

    it("clears the results and the window of a channel they have left", async () => {
      const setup = await setUp();
      const { id } = await ask(setup);
      expect(await find(setup, "anyone")).toEqual(["anyone in?"]);
      const { window } = await openWindow(setup, id);
      expect(window.getView().status).toBe("ready");
      await setup.source.clubs.removeFromChannel(setup.channelId, setup.source.viewerId);
      expect(setup.source.search.getView().hits).toEqual([]);
      expect(window.getView()).toMatchObject({ status: "missing", messages: [] });
      // It is public, so they still see its name in the list, but not what is said there.
      expect(await find(setup, "anyone")).toEqual([]);
    });

    const newPhoto = (description?: string): NewPhoto => ({
      ...{ key: crypto.randomUUID(), type: "image/jpeg", width: 1200, height: 800 },
      full: new Blob(["full"], { type: "image/jpeg" }),
      preview: new Blob(["preview"], { type: "image/jpeg" }),
      ...(description && { description }),
    });
    async function look({ source: { photos }, channelId }: ContractSetup, id: string, version: "full" | "preview") {
      onTestFinished(photos.watch(channelId, id, version, () => {}));
      const view = () => photos.getView(id, version);
      await expect.poll(() => view().status).not.toBe("loading");
      return view;
    }
    const textOf = async (view: PhotoView) => (view.status === "ready" ? (await fetch(view.url)).text() : view.status);

    it("sends photos in their order, with and without text", async () => {
      const setup = await setUp();
      const { channel } = await open(setup);
      const last = () => channel.getView().messages.at(-1)!;
      const chosen = [newPhoto("The bridge"), newPhoto()];
      channel.send("  ", chosen);
      const { key } = last();
      const size = { type: "image/jpeg", width: 1200, height: 800 };
      const described = [{ ...size, description: "The bridge" }, size];
      expect(last()).toMatchObject({ body: "", state: "sending", photos: described });
      // At once, before anything is uploaded.
      expect(await textOf(setup.source.photos.getView(last().photos![0]!.id, "preview"))).toBe("preview");
      await expect.poll(() => last().state).toBe("sent");
      expect(last()).toMatchObject({ key, body: "", photos: described });
      const [first] = last().photos!;
      expect(await textOf((await look(setup, first!.id, "full"))())).toBe("full");
      expect(setup.source.photos.getProgress(key)).toBeNull();

      const { thread } = await openThread(setup, last().id!);
      expect(thread.getView().messages[0]?.photos).toEqual(last().photos);
      thread.send("and one more", [newPhoto()]);
      await expect.poll(() => thread.getView().messages.at(-1)).toMatchObject({ state: "sent", photos: [size] });
      const { window } = await openWindow(setup, last().id!);
      expect(window.getView().messages.at(-1)?.photos).toEqual(last().photos);
      const { photos } = last();
      setup.resync();
      await setup.otherPosts("after it");
      await expect.poll(() => last().body).toBe("after it");
      expect(channel.getView().messages.at(-2)).toMatchObject({ key, photos });
    });

    it("lets a message with photos lose its text, and takes the photos with it when it is deleted", async () => {
      const { channel } = await open(await setUp());
      const last = () => channel.getView().messages.at(-1)!;
      channel.send("look", [newPhoto()]);
      await expect.poll(() => last().state).toBe("sent");
      expect(await channel.edit(last().key, " ")).toBe(true);
      expect(last()).toMatchObject({ body: "", edited: true, photos: [expect.anything()] });
      expect(await channel.remove(last().key)).toBe(true);
      expect(last()).toMatchObject({ body: "", deleted: true });
      expect(last().photos).toBeUndefined();
      channel.send("without");
      await expect.poll(() => last().state).toBe("sent");
      expect(await channel.edit(last().key, " ")).toBe(false);
    });

    it("shows other people's photos, until the viewer has left", async () => {
      const setup = await setUp();
      const { channel } = await open(setup);
      await setup.otherPosts("look at this", { photo: "A muddy trail" });
      await expect.poll(() => bodies(channel.getView()).at(-1)).toBe("look at this");
      const [photo] = channel.getView().messages.at(-1)!.photos!;
      expect(photo).toMatchObject({ width: 1200, height: 800, description: "A muddy trail" });
      const view = await look(setup, photo!.id, "preview");
      expect(await textOf(view())).toBe("preview");
      const { url } = view() as { url: string };
      await setup.source.clubs.removeFromChannel(setup.channelId, setup.source.viewerId);
      expect(view().status).not.toBe("ready");
      await expect(fetch(url)).rejects.toThrow();
    });

    it("forgets a channel once they have left it", async () => {
      const setup = await setUp();
      const { channel, id } = await ask(setup);
      await setup.otherReplies("anyone in?", "me");
      const { thread } = await openThread(setup, id);
      await setup.source.clubs.removeFromChannel(setup.channelId, setup.source.viewerId);
      expect(channel.getView()).toMatchObject({ status: "no-access", messages: [] });
      expect(thread.getView()).toMatchObject({ status: "no-access", messages: [] });
      expect(setup.source.unread.getCounts().has(setup.channelId)).toBe(false);
      await setup.source.clubs.addToChannel(setup.channelId, setup.source.viewerId);
      const again = await open(setup);
      expect(again.channel.getView().messages.length).toBeGreaterThan(0);
      // They are no longer in the thread, so what they hadn't read there doesn't come back.
      setup.resync();
      await expect.poll(async () => setup.source.unread.getCounts().get(setup.channelId)?.replies).toBeUndefined();
    });

    it("leaves a club, but not as its owner, who can only delete it", async () => {
      const setup = await setUp();
      const { source, channelId } = setup;
      const { clubs, viewerId } = source;
      const { channel } = await open(setup);
      const has = (id: string) => clubs.getHome().clubs.some((club) => club.id === id);
      const joined = clubs.getHome().clubs.find(({ channels }) => channels.some(({ id }) => id === channelId))!;
      const other = joined.memberIds.find((id) => id !== viewerId)!;
      expect([
        await clubs.deleteClub(joined.id),
        await clubs.setRole(joined.id, other, "admin"),
        await clubs.removeFromClub(joined.id, other, false),
      ]).toEqual([false, false, false]);
      expect(await clubs.removeFromClub(joined.id, viewerId, false)).toBe(true);
      expect(has(joined.id)).toBe(false);
      expect(channel.getView()).toMatchObject({ status: "no-access", messages: [] });

      const own = await clubs.create({ name: "Chess", description: "", crest: "dice", colorPair: "plum" });
      if (!own || !("clubId" in own)) throw new Error("No club");
      expect(await clubs.removeFromClub(own.clubId, viewerId, false)).toBe(false);
      expect(has(own.clubId)).toBe(true);
      expect(await clubs.deleteClub(own.clubId)).toBe(true);
      expect(has(own.clubId)).toBe(false);
    });
  });
}
