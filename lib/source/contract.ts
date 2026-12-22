import { describe, expect, it, onTestFinished } from "vitest";
import { PAGE_SIZE } from "../domain/chat.ts";
import type { ChannelView, ChatSource } from "./chat-source.ts";

export type ContractSetup = {
  source: ChatSource;
  /** A channel the viewer is in, with at least one message from someone else. */
  channelId: string;
  /** A channel that exists but that the viewer isn't in. */
  forbiddenId: string;
  /** Someone else posts. `silently` loses the live hint. */
  otherPosts: (body: string, options?: { silently?: boolean }) => Promise<void>;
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
  });
}
