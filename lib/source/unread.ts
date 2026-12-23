import { COUNT_LIMIT, type Row, type Unread } from "../domain/chat.ts";
import type { Backend } from "./chat-source.ts";

type Watched = Pick<Backend, "fetchUnread" | "markRead" | "markThreadRead" | "watch">;

export type Counts = {
  /** In the channel itself. */
  count: number;
  /** In the channel and its threads together. They are part of the other two, not on top of them. */
  mentions: number;
  /** In threads they are in. Left out when there are none. */
  replies?: number;
};
/** In one thread. */
export type ThreadCounts = Pick<Unread, "count" | "mentions"> & { channelId: string };

export type UnreadStore = {
  /** Only channels with something unread. The same map until something changes. */
  getCounts: () => ReadonlyMap<string, Counts>;
  /** Only threads with something unread, by the message they hang from. The newest first within a channel. */
  getThreads: () => ReadonlyMap<string, ThreadCounts>;
  /** Where something was sent since the page was opened, anyone's. A higher number is later. */
  getMoved: () => ReadonlyMap<string, number>;
  /** How many messages in Activity they haven't read, where those are. */
  getActivity: () => number;
  /** Watches every channel they are in from the first listener until the last one leaves. */
  subscribe: (listener: () => void) => () => void;
};

const NONE: ReadonlyMap<string, Counts> = new Map();
const NO_THREADS: ReadonlyMap<string, ThreadCounts> = new Map();
const NOTHING_MOVED: ReadonlyMap<string, number> = new Map();
const RETRY_MS = [1000, 2000, 5000, 10_000, 30_000];

type Listeners = {
  /** How far they have read in a channel, here or on another device. */
  onRead: (channelId: string, seq: number) => void;
  /** The same for a thread. */
  onThreadRead: (channelId: string, threadId: string, seq: number) => void;
  /** Their clubs or channels may have changed, or a meet-up in them, or what may interrupt them. */
  onClubs: () => void;
  /** What is unread may have changed. */
  onPositions: () => void;
  /** Something in Activity may be new, changed or gone. Not for just any new message. */
  onActivity: () => void;
  /** Nothing new can come into this one. */
  isClosed: (channelId: string) => boolean;
};

export function createUnread(
  backend: Watched,
  { onRead, onThreadRead, onClubs, onPositions, onActivity, isClosed }: Listeners,
) {
  let rows: Unread[] = [];
  let counts = NONE;
  let threads = NO_THREADS;
  let activity = 0;
  /** What the server last counted of it. */
  let counted = "";
  let moved = NOTHING_MOVED;
  let moves = 0;
  const latest = new Map<string, number>();
  /** How far they have read as far as this device knows, which can be ahead of the server. */
  const read = new Map<string, number>();
  /** What the server is known to have. */
  const stored = new Map<string, number>();
  const saving = new Set<string>();
  /** How far they have read in threads. Reading the channel doesn't move it. */
  const threadRead = new Map<string, number>();
  /** How far the server knows. */
  const threadStored = new Map<string, number>();
  const savingThreads = new Set<string>();
  let threadTimer: ReturnType<typeof setTimeout> | undefined;
  /** Refused since the running request began, so its answer may still have them. */
  const refused = new Set<string>();
  const saveTimers = new Map<string, ReturnType<typeof setTimeout>>();
  let saveFailures = 0;
  const listeners = new Set<() => void>();
  let watch: ReturnType<Backend["watch"]> | null = null;
  /** Changes when watching stops, so a late answer is ignored. */
  let visit = 0;
  let loading = false;
  let again = false;
  let askedTwice = false;
  let failures = 0;
  let retryTimer: ReturnType<typeof setTimeout> | undefined;

  const readUpTo = (channelId: string) => read.get(channelId) ?? 0;
  const threadReadUpTo = (threadId: string) => threadRead.get(threadId) ?? 0;

  /** This row was counted before they read part of what it counts. Only the server can say what is left. */
  const isStale = ({ channelId, readSeq, latestSeq }: Unread) =>
    readSeq < readUpTo(channelId) && readUpTo(channelId) < latestSeq;

  function changed() {
    const next = new Map<string, Counts>();
    const nextThreads = new Map<string, ThreadCounts>();
    let nextActivity = 0;
    for (const row of rows) {
      const { channelId } = row;
      const sum = left(row, readUpTo(channelId));
      let replies = 0;
      nextActivity += sum.mentions;
      for (const thread of row.threads ?? []) {
        const { count, mentions } = left(thread, threadReadUpTo(thread.id));
        if (count === 0) continue;
        nextThreads.set(thread.id, { channelId, count, mentions });
        nextActivity += Math.min(thread.activity, count);
        replies += count;
        sum.mentions += mentions;
      }
      if (sum.count + replies > 0) next.set(channelId, replies > 0 ? { ...sum, replies } : sum);
    }
    onPositions();
    if (isSame(next, counts) && isSame(nextThreads, threads) && nextActivity === activity) return;
    activity = nextActivity;
    counts = next;
    threads = nextThreads;
    for (const listener of listeners) listener();
  }

  /** The first look only says where everything stands. */
  function noticeMoves() {
    const news = rows.filter(({ channelId, latestSeq }) => latestSeq > (latest.get(channelId) ?? Infinity));
    for (const { channelId, latestSeq } of rows) latest.set(channelId, latestSeq);
    if (news.length === 0) return;
    moved = new Map([...moved, ...news.map(({ channelId }): [string, number] => [channelId, ++moves])]);
    for (const listener of listeners) listener();
  }

  /** A new message only matters to Activity when it adds to it. Beyond the limit nobody counts, so any may do that. */
  function noticeActivity() {
    const now = JSON.stringify(
      rows.map(({ channelId, mentions, latestSeq, threads = [] }) => [
        channelId,
        mentions < COUNT_LIMIT ? mentions : latestSeq,
        threads.map((thread) => [thread.id, thread.activity < COUNT_LIMIT ? thread.activity : thread.latestSeq]),
      ]),
    );
    if (now === counted) return;
    counted = now;
    onActivity();
  }

  function learnThread(channelId: string, threadId: string, seq: number): boolean {
    noteThreadStored(threadId, seq);
    if (seq <= threadReadUpTo(threadId)) return false;
    threadRead.set(threadId, seq);
    onThreadRead(channelId, threadId, seq);
    return true;
  }

  const noteThreadStored = (id: string, seq: number) => threadStored.set(id, Math.max(threadStored.get(id) ?? 0, seq));
  const isThreadBehind = (id: string) => (threadStored.get(id) ?? 0) < threadReadUpTo(id);

  /**
   * Tells the server about threads that it still counts as unread and they have read. For any other thread there is
   * nothing to tell: either it knows, or they aren't in it.
   */
  function saveThreads() {
    for (const { channelId, threads = [] } of rows)
      for (const { id } of threads) if (isThreadBehind(id)) void saveThread(channelId, id);
  }

  async function saveThread(channelId: string, id: string) {
    if (savingThreads.has(id)) return;
    savingThreads.add(id);
    const seq = threadReadUpTo(id);
    try {
      await backend.markThreadRead(channelId, id, seq);
      savingThreads.delete(id);
      noteThreadStored(id, seq);
      // They may have read on meanwhile.
      if (isThreadBehind(id)) return saveThreads();
      // Something newer was counted along, and only the server knows how much is left.
      const counted = rows.flatMap(({ threads = [] }) => threads).find((thread) => thread.id === id);
      if (counted && counted.latestSeq > seq) void load();
    } catch {
      savingThreads.delete(id);
      clearTimeout(threadTimer);
      if (watch) threadTimer = setTimeout(saveThreads, RETRY_MS[2]);
    }
  }

  /** The server has this. True if it is news to this device. */
  function learn(channelId: string, seq: number): boolean {
    stored.set(channelId, Math.max(stored.get(channelId) ?? 0, seq));
    if (seq <= readUpTo(channelId)) return false;
    read.set(channelId, seq);
    onRead(channelId, seq);
    return true;
  }

  /** One request at a time, and one more afterwards if anything happened meanwhile. */
  async function load() {
    if (!watch) return;
    if (loading) return void (again = true);
    clearTimeout(retryTimer);
    loading = true;
    refused.clear();
    again = false;
    const asked = visit;
    try {
      const answer = await backend.fetchUnread();
      if (asked !== visit) return;
      failures = 0;
      rows = answer.filter(({ channelId }) => !refused.has(channelId));
      for (const { channelId, readSeq, threads = [] } of rows) {
        learn(channelId, readSeq);
        for (const thread of threads) learnThread(channelId, thread.id, thread.readSeq);
      }
      watch?.follow(rows.map(({ channelId }) => channelId).filter((id) => !isClosed(id)));
      noticeMoves();
      noticeActivity();
      changed();
      saveThreads();
      // The server already had the position, so this answer was simply older. Otherwise saving it asks again.
      // Only once: a server that keeps disagreeing must not be asked forever.
      const older = rows.some((row) => isStale(row) && !isBehind(row.channelId));
      if (older && !askedTwice) again = true;
      askedTwice = older && !askedTwice;
    } catch {
      if (asked !== visit) return;
      again = false;
      retryTimer = setTimeout(load, RETRY_MS[Math.min(failures++, RETRY_MS.length - 1)]);
    }
    loading = false;
    if (again) void load();
  }

  const isBehind = (channelId: string) => (stored.get(channelId) ?? 0) < readUpTo(channelId);

  async function save(channelId: string) {
    if (saving.has(channelId)) return;
    saving.add(channelId);
    clearTimeout(saveTimers.get(channelId));
    try {
      while (isBehind(channelId)) {
        const seq = readUpTo(channelId);
        await backend.markRead(channelId, seq);
        stored.set(channelId, Math.max(stored.get(channelId) ?? 0, seq));
      }
      saveFailures = 0;
      if (rows.some((row) => row.channelId === channelId && isStale(row))) void load();
    } catch {
      const wait = RETRY_MS[Math.min(saveFailures++, RETRY_MS.length - 1)];
      // Not for a channel that was dropped meanwhile.
      if (watch && isBehind(channelId))
        saveTimers.set(
          channelId,
          setTimeout(() => save(channelId), wait),
        );
    }
    saving.delete(channelId);
  }

  const store: UnreadStore = {
    getCounts: () => counts,
    getThreads: () => threads,
    getMoved: () => moved,
    getActivity: () => activity,
    subscribe(listener) {
      listeners.add(listener);
      if (!watch) {
        watch = backend.watch((event) => {
          // Reading elsewhere can hide from the counts that something was added.
          if (event.type === "read" || event.type === "thread" || event.type === "clubs") onActivity();
          else if (event.type === "changed" && !event.onlyNew) onActivity();
          if (event.type === "read") {
            if (learn(event.channelId, event.seq)) changed();
            const row = rows.find(({ channelId }) => channelId === event.channelId);
            // Only part of it was read, or there is more than we knew of: the server has the count.
            if (!row || isStale(row) || event.seq > row.latestSeq) void load();
            return;
          }
          if (event.type === "thread") {
            const { channelId, threadId, seq } = event;
            if (learnThread(channelId, threadId, seq)) changed();
            const known = rows.flatMap(({ threads = [] }) => threads).find(({ id }) => id === threadId);
            // Only part of it was read, so the server has the count.
            if (known && known.latestSeq > seq) void load();
            return;
          }
          if (event.type === "meetup" || event.type === "settings") return onClubs();
          if (event.type === "clubs") onClubs();
          for (const channelId of read.keys()) void save(channelId);
          void load();
        });
        void load();
      }
      return () => {
        listeners.delete(listener);
        if (listeners.size > 0 || !watch) return;
        watch.stop();
        watch = null;
        visit++;
        loading = false;
        clearTimeout(retryTimer);
        clearTimeout(threadTimer);
        for (const timer of saveTimers.values()) clearTimeout(timer);
      };
    },
  };

  return {
    store,
    readUpTo,
    threadReadUpTo,
    /** Whether they have yet to read this, in the channel or in its thread. */
    isNew(channelId: string, { seq, parentId }: Pick<Row, "seq" | "parentId">): boolean {
      const row = rows.find((row) => row.channelId === channelId);
      if (!parentId) return row !== undefined && seq > readUpTo(channelId);
      return Boolean(row?.threads?.some(({ id }) => id === parentId)) && seq > threadReadUpTo(parentId);
    },
    /** There may be channels it doesn't know of yet. */
    look: () => void load(),
    /** They were turned away from this channel, so its count goes at once. */
    drop(channelId: string) {
      refused.add(channelId);
      read.delete(channelId);
      stored.delete(channelId);
      clearTimeout(saveTimers.get(channelId));
      saveTimers.delete(channelId);
      rows = rows.filter((row) => row.channelId !== channelId);
      changed();
      void load();
    },
    /** They have seen everything up to here. Clears the count at once, and tells the server. */
    markRead(channelId: string, seq: number) {
      if (seq > readUpTo(channelId)) {
        read.set(channelId, seq);
        changed();
      }
      void save(channelId);
    },
    /** The same for a thread. */
    markThreadRead(threadId: string, seq: number) {
      if (seq <= threadReadUpTo(threadId)) return;
      threadRead.set(threadId, seq);
      changed();
      saveThreads();
    },
  };
}

type Position = Pick<Unread, "latestSeq" | "count" | "mentions">;
/** What remains of a count once they have read up to a seq. At most, until the server has counted again. */
function left({ latestSeq, count, mentions }: Position, readSeq: number) {
  const most = Math.max(0, latestSeq - readSeq);
  return { count: Math.min(count, most), mentions: Math.min(mentions, most) };
}

const isSame = <Value extends object>(a: ReadonlyMap<string, Value>, b: ReadonlyMap<string, Value>) =>
  JSON.stringify([...a]) === JSON.stringify([...b]);

export const noCounts = () => NONE;
export const noThreads = () => NO_THREADS;
export const nothingMoved = () => NOTHING_MOVED;
