import { type Row, type ThreadPage } from "../domain/chat.ts";
import type { Backend, ChannelView, Connection, ViewMessage } from "./chat-source.ts";
import { NoAccess } from "./no-access.ts";
import type { createUnread } from "./unread.ts";

/** What the channel tells its open threads. */
export type ChannelNews =
  /** Something may have been missed. */
  | { type: "resync" }
  /** The message with this seq was changed. The channel may not have it loaded. */
  | { type: "changed"; seq: number }
  /** Rows as the channel loads them, so replies are stubs. */
  | { type: "rows"; rows: readonly Row[] }
  | { type: "connection" }
  /** The viewer is no longer in the channel. */
  | { type: "lost" };

export type ThreadView = {
  status: "loading" | "ready" | "no-access";
  /** The message the thread hangs from, then the replies in order. */
  messages: ViewMessage[];
  /** Without the deleted ones. */
  count: number;
  /** There are more than can be shown. */
  hasEarlier: boolean;
  /** Other people's replies that haven't been on screen yet. */
  unread: number;
  newFrom: ChannelView["newFrom"];
  connection: Connection;
};

export type OpenedThread = {
  getView: () => ThreadView;
  subscribe: (listener: () => void) => () => void;
  /** As for a channel. */
  looked: (newestOnScreen: boolean) => void;
};

const RETRY_MS = [1000, 2000, 5000, 10_000, 30_000];

type Channel = {
  /** Keeps the channel open for as long as the thread is, and says what happens in it. */
  follow: (listen: (news: ChannelNews) => void) => () => void;
  getConnection: () => Connection;
  toView: (row: Row) => ViewMessage;
  /** People who may be new to the club. */
  meet: (rows: Row[]) => void;
};

/**
 * One thread with its replies' text. It loads all of it again whenever the channel hears of a reply that is new or has
 * changed. The channel itself only ever has stubs of them, so neither can overwrite the other.
 */
export function openThread(
  backend: Pick<Backend, "viewerId" | "fetchThread">,
  channelId: string,
  threadId: string,
  channel: Channel,
  reads: Pick<ReturnType<typeof createUnread>, "threadReadUpTo" | "markThreadRead">,
) {
  let page: ThreadPage | null = null;
  let noAccess = false;
  /** How far they have read. Someone who isn't in the thread starts at its end. */
  let readSeq = 0;
  let line: { after: number; count: number } | null = null;
  let loading = false;
  /** What happened since the running request began, and may not be in its answer. */
  let missed: ChannelNews[] = [];
  let failures = 0;
  let retryTimer: ReturnType<typeof setTimeout> | undefined;
  /** Changes when the thread closes, so an answer from an earlier visit is ignored. */
  let visit = 0;
  let unfollow: (() => void) | null = null;
  const listeners = new Set<() => void>();
  let view = buildView();

  const newAfter = (seq: number) =>
    (page?.replies ?? []).filter((row) => row.seq > seq && row.authorId !== backend.viewerId && !row.deleted);

  function buildView(): ThreadView {
    const connection = channel.getConnection();
    if (!page) {
      const status = noAccess ? "no-access" : "loading";
      return { status, messages: [], count: 0, hasEarlier: false, unread: 0, newFrom: null, connection };
    }
    const first = line && newAfter(line.after)[0];
    return {
      status: "ready",
      messages: [page.parent, ...page.replies].map(channel.toView),
      count: page.replies.filter(({ deleted }) => !deleted).length,
      hasEarlier: page.hasEarlier,
      unread: newAfter(readSeq).length,
      newFrom: first ? { key: channel.toView(first).key, count: line!.count } : null,
      connection,
    };
  }

  function changed() {
    view = buildView();
    for (const listener of listeners) listener();
  }

  function forget() {
    page = null;
    readSeq = 0;
    line = null;
    missed = [];
  }

  /** Whether the loaded thread is out of date because of this. */
  function isNews(news: ChannelNews): boolean {
    if (news.type === "resync" || !page) return true;
    const held = [page.parent, ...page.replies];
    if (news.type === "changed") return held.some(({ seq }) => seq === news.seq);
    if (news.type !== "rows") return false;
    const { latestSeq } = page;
    return news.rows.some((row) => {
      if (row.id !== threadId && row.parentId !== threadId) return false;
      const own = held.find(({ id }) => id === row.id);
      // One from before the last answer that isn't in it was left out because there are too many.
      return own ? row.rev > own.rev : row.seq > latestSeq;
    });
  }

  /** One request at a time, and one more if something changed meanwhile that isn't in the answer. */
  async function load() {
    if (!unfollow || loading) return;
    clearTimeout(retryTimer);
    retryTimer = undefined;
    loading = true;
    missed = [];
    const asked = visit;
    try {
      const next = await backend.fetchThread(channelId, threadId);
      if (asked !== visit) return;
      failures = 0;
      noAccess = false;
      const isFirst = !page;
      page = next;
      readSeq = Math.max(readSeq, next.readSeq ?? 0, reads.threadReadUpTo(threadId));
      if (isFirst) {
        if (next.readSeq === null) readSeq = next.latestSeq;
        const { length: count } = newAfter(readSeq);
        line = count > 0 ? { after: readSeq, count } : null;
      }
      channel.meet([next.parent, ...next.replies]);
    } catch (error) {
      if (asked !== visit) return;
      if (error instanceof NoAccess) {
        // Told to look again after asking, so this refusal may be out of date.
        const again = missed.some(({ type }) => type === "resync");
        forget();
        noAccess = true;
        if (again) missed = [{ type: "resync" }];
      } else {
        retryTimer = setTimeout(() => void load(), RETRY_MS[Math.min(failures++, RETRY_MS.length - 1)]);
      }
    }
    loading = false;
    changed();
    if (retryTimer === undefined && missed.some(isNews)) void load();
  }

  function hear(news: ChannelNews) {
    if (news.type === "lost") {
      visit++;
      loading = false;
      clearTimeout(retryTimer);
      retryTimer = undefined;
      forget();
      noAccess = true;
      return changed();
    }
    if (news.type === "connection") return changed();
    // Also while access may be coming back: the answer can be older than this.
    if (loading) return void missed.push(news);
    // Until we know it is back, only a resync is a reason to ask.
    if (noAccess && news.type !== "resync") return;
    // Without a page the next attempt is already waiting, and only a resync is worth cutting that short.
    if (news.type === "resync" || (page && isNews(news))) void load();
  }

  const opened: OpenedThread = {
    getView: () => view,

    subscribe(listener) {
      listeners.add(listener);
      if (!unfollow) {
        // Set first: following may open the channel, which reports straight away.
        unfollow = () => {};
        unfollow = channel.follow(hear);
        void load();
      }
      return () => {
        listeners.delete(listener);
        if (listeners.size > 0 || !unfollow) return;
        unfollow();
        unfollow = null;
        clearTimeout(retryTimer);
        retryTimer = undefined;
        // Start fresh next time, as the channel does.
        visit++;
        loading = false;
        noAccess = false;
        forget();
        view = buildView();
      };
    },

    looked(newestOnScreen) {
      if (!page) return;
      if (newestOnScreen) {
        const newest = page.replies.at(-1)?.seq ?? 0;
        const moved = newest > readSeq;
        readSeq = Math.max(readSeq, newest);
        if (newest > 0) reads.markThreadRead(threadId, newest);
        if (moved) changed();
      } else {
        const { length: count } = newAfter(readSeq);
        if (count === 0 || (line && line.after >= readSeq)) return;
        line = { after: readSeq, count };
        changed();
      }
    },
  };

  return {
    opened,
    /** They read up to here on another device. */
    readElsewhere(seq: number) {
      if (!page || seq <= readSeq) return;
      readSeq = seq;
      changed();
    },
  };
}
