import type { WindowAt, WindowPage, WindowRow } from "../domain/window.ts";
import type { Backend, ChannelView, MessageHandlers, ViewMessage } from "./chat-source.ts";
import { NoAccess } from "./no-access.ts";
import type { ChannelNews } from "./thread.ts";

export type WindowView = {
  /** "missing" says the same of a message that is deleted, that isn't theirs to see and that never was. */
  status: "loading" | "ready" | "missing";
  messages: ViewMessage[];
  /** The one that was asked for, by its key. */
  target: string | null;
  older: ChannelView["older"];
  newer: ChannelView["older"];
};

/** Some messages around an earlier one. It knows nothing of read positions, so looking at them moves none. */
export type OpenedWindow = MessageHandlers & {
  getView: () => WindowView;
  subscribe: (listener: () => void) => () => void;
  loadOlder: () => void;
  loadNewer: () => void;
};

const RETRY_MS = [1000, 2000, 5000, 10_000, 30_000];

type Channel = {
  /** Keeps the channel open for as long as the window is, and says what happens in it. */
  follow: (listen: (news: ChannelNews) => void) => () => void;
  toView: (row: WindowRow) => ViewMessage;
  actionsIn: (rows: () => readonly WindowRow[], threadId?: string) => MessageHandlers;
  /** Finds out whether the viewer is still in there. */
  askAgain: () => void;
  /** People who may be new to the club. */
  meet: (rows: WindowRow[]) => void;
};

/**
 * A stretch of a channel or a thread around one message, apart from the live list, which stays as it was. It grows on
 * both sides without gaps, and what is in it is read again whenever the channel hears of a change.
 */
export function openWindow(
  backend: Pick<Backend, "fetchWindow">,
  channelId: string,
  threadId: string | undefined,
  messageId: string,
  channel: Channel,
): OpenedWindow {
  /** In order, and everything in between is here. */
  let rows: WindowRow[] = [];
  let status: WindowView["status"] = "loading";
  let hasOlder = false;
  let hasNewer = false;
  let latestSeq = 0;
  /** What didn't load when they asked for it. */
  let failed: "older" | "newer" | null = null;
  /** The running request. One at a time, so an answer always fits what is here. */
  let busy: "first" | "older" | "newer" | "again" | null = null;
  /** What to do after it. */
  let next: "older" | "newer" | null = null;
  let isStale = false;
  /** What happened since the running request began, and may not be in its answer. */
  let missed: ChannelNews[] = [];
  let failures = 0;
  let retryTimer: ReturnType<typeof setTimeout> | undefined;
  /** Changes when the window closes, so an answer from an earlier visit is ignored. */
  let visit = 0;
  let unfollow: (() => void) | null = null;
  const listeners = new Set<() => void>();
  let view = buildView();

  function buildView(): WindowView {
    const side = (name: "older" | "newer", has: boolean) =>
      !has ? "none" : busy === name || next === name ? "loading" : failed === name ? "failed" : "more";
    const messages = rows.map((row) => ({ ...channel.toView(row), ...(row.thread && { thread: row.thread }) }));
    return {
      status,
      messages,
      target: messages.find(({ id }) => id === messageId)?.key ?? null,
      older: side("older", hasOlder),
      newer: side("newer", hasNewer),
    };
  }

  function changed() {
    view = buildView();
    for (const listener of listeners) listener();
  }

  /** Rows never go away, and the copy with more changes in it is the newer one. */
  function merge(incoming: readonly WindowRow[]) {
    const byId = new Map(rows.map((row) => [row.id, row]));
    for (const row of incoming) {
      const held = byId.get(row.id);
      // The summary doesn't go by `rev`: only the replies change it.
      if (held && held.rev > row.rev) byId.set(row.id, { ...held, thread: row.thread });
      else byId.set(row.id, row);
    }
    rows = [...byId.values()].sort((a, b) => a.seq - b.seq);
  }

  const ask = (at: WindowAt) => backend.fetchWindow(channelId, threadId, at);

  async function loadFirst(isCurrent: () => boolean) {
    const page = await ask({ around: messageId });
    if (!isCurrent()) return;
    rows = page.rows;
    ({ hasOlder, hasNewer, latestSeq } = page);
    status = "ready";
    channel.meet(page.rows);
  }

  async function loadSide(side: "older" | "newer", isCurrent: () => boolean) {
    const page = await ask(side === "older" ? { before: rows[0]!.seq } : { after: rows.at(-1)!.seq });
    if (!isCurrent()) return;
    merge(page.rows);
    if (side === "older") hasOlder = page.hasOlder;
    else hasNewer = page.hasNewer;
    channel.meet(page.rows);
  }

  /** Everything that is here, and what has come since if this is the end. */
  async function loadAgain(isCurrent: () => boolean) {
    const last = rows.at(-1)!.seq;
    let after = rows[0]!.seq - 1;
    let first: number | null = null;
    for (;;) {
      const page: WindowPage = await ask(hasNewer ? { after, upTo: last } : { after });
      if (!isCurrent()) return;
      first ??= page.latestSeq;
      merge(page.rows);
      channel.meet(page.rows);
      if (!page.hasNewer || page.rows.length === 0) break;
      after = page.rows.at(-1)!.seq;
    }
    latestSeq = first;
  }

  async function work() {
    if (busy || !unfollow || retryTimer !== undefined || status === "missing") return;
    busy = status === "loading" ? "first" : isStale ? "again" : next;
    if (!busy) return;
    const doing = busy;
    if (doing === "again") isStale = false;
    else if (doing !== "first") next = null;
    missed = [];
    const asked = visit;
    const isCurrent = () => asked === visit;
    try {
      if (doing === "first") await loadFirst(isCurrent);
      else if (doing === "again") await loadAgain(isCurrent);
      else await loadSide(doing, isCurrent);
      if (!isCurrent()) return;
      failures = 0;
    } catch (error) {
      if (!isCurrent()) return;
      if (error instanceof NoAccess) {
        // Told to look again after asking, so this refusal may be out of date. Otherwise nothing in here is theirs.
        if (!missed.some(({ type }) => type === "resync")) {
          lose();
          // At first it can be only this message. Later it is the whole channel, which may not have heard.
          if (doing !== "first") channel.askAgain();
          return;
        }
      } else if (doing === "older" || doing === "newer") failed = doing;
      else {
        isStale ||= doing === "again";
        retryTimer = setTimeout(retryNow, RETRY_MS[Math.min(failures++, RETRY_MS.length - 1)]);
      }
    }
    busy = null;
    if (status === "ready" && missed.some(isNews)) isStale = true;
    changed();
    void work();
  }

  function retryNow() {
    clearTimeout(retryTimer);
    retryTimer = undefined;
    void work();
  }

  function forget() {
    visit++;
    clearTimeout(retryTimer);
    retryTimer = undefined;
    rows = [];
    status = "loading";
    hasOlder = hasNewer = isStale = false;
    failed = busy = next = null;
    missed = [];
    failures = 0;
  }

  function lose() {
    forget();
    status = "missing";
    changed();
  }

  /** Whether what is shown is out of date because of this. */
  function isNews(news: ChannelNews): boolean {
    if (news.type === "resync") return true;
    // A reply that changed may be in the summary of a message here. It comes after that message.
    if (news.type === "changed") return news.seq >= rows[0]!.seq;
    // Their own reply to a message here.
    if (news.type === "own") return rows.some(({ id }) => id === news.row.parentId);
    if (news.type !== "rows") return false;
    return news.rows.some(({ seq, parentId }) => {
      if (seq <= latestSeq) return false;
      if (threadId !== undefined) return parentId === threadId && !hasNewer;
      return parentId ? rows.some(({ id }) => id === parentId) : !hasNewer;
    });
  }

  function hear(news: ChannelNews) {
    if (news.type === "lost") return lose();
    if (news.type === "view") return changed();
    if (status === "missing") {
      // Access may have come back.
      if (news.type !== "resync") return;
      status = "loading";
      changed();
    }
    const held = news.type === "own" && rows.find(({ id }) => id === news.row.id);
    if (news.type === "own" && held) {
      merge([{ ...news.row, thread: held.thread }]);
      changed();
    }
    if (busy) return void missed.push(news);
    if (status === "ready" && isNews(news)) isStale = true;
    if (news.type === "resync") return retryNow();
    void work();
  }

  const load = (side: "older" | "newer", has: () => boolean) => () => {
    if (status !== "ready" || !has() || busy === side) return;
    failed = null;
    next = side;
    void work();
    changed();
  };

  return {
    ...channel.actionsIn(() => rows, threadId),
    getView: () => view,

    subscribe(listener) {
      listeners.add(listener);
      if (!unfollow) {
        // Set first: following may open the channel, which reports straight away.
        unfollow = () => {};
        unfollow = channel.follow(hear);
        void work();
      }
      return () => {
        listeners.delete(listener);
        if (listeners.size > 0 || !unfollow) return;
        unfollow();
        unfollow = null;
        // Start fresh next time, as the channel does.
        forget();
        view = buildView();
      };
    },

    loadOlder: load("older", () => hasOlder),
    loadNewer: load("newer", () => hasNewer),
  };
}
