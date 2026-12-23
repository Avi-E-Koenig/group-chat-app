import type { Unread } from "../domain/chat.ts";
import type { Backend } from "./chat-source.ts";

type Watched = Pick<Backend, "fetchUnread" | "markRead" | "watch">;

/** Mentions are part of the count, not on top of it. */
export type Counts = Pick<Unread, "count" | "mentions">;

export type UnreadStore = {
  /** Only channels with something unread. The same map until something changes. */
  getCounts: () => ReadonlyMap<string, Counts>;
  /** Where something was sent since the page was opened, anyone's. A higher number is later. */
  getMoved: () => ReadonlyMap<string, number>;
  /** Watches every channel they are in from the first listener until the last one leaves. */
  subscribe: (listener: () => void) => () => void;
};

const NONE: ReadonlyMap<string, Counts> = new Map();
const NOTHING_MOVED: ReadonlyMap<string, number> = new Map();
const RETRY_MS = [1000, 2000, 5000, 10_000, 30_000];

type Listeners = {
  /** How far they have read in a channel, here or on another device. */
  onRead: (channelId: string, seq: number) => void;
  /** Their clubs or channels may have changed, or a meet-up in them. */
  onClubs: () => void;
  /** Nothing new can come into this one. */
  isClosed: (channelId: string) => boolean;
};

export function createUnread(backend: Watched, { onRead, onClubs, isClosed }: Listeners) {
  let rows: Unread[] = [];
  let counts = NONE;
  let moved = NOTHING_MOVED;
  let moves = 0;
  const latest = new Map<string, number>();
  /** How far they have read as far as this device knows, which can be ahead of the server. */
  const read = new Map<string, number>();
  /** What the server is known to have. */
  const stored = new Map<string, number>();
  const saving = new Set<string>();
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

  /** This row was counted before they read part of what it counts. Only the server can say what is left. */
  const isStale = ({ channelId, readSeq, latestSeq }: Unread) =>
    readSeq < readUpTo(channelId) && readUpTo(channelId) < latestSeq;

  function changed() {
    const next = new Map<string, Counts>();
    for (const { channelId, latestSeq, count, mentions } of rows) {
      const most = latestSeq - readUpTo(channelId);
      if (count > 0 && most > 0) {
        next.set(channelId, { count: Math.min(count, most), mentions: Math.min(mentions, most) });
      }
    }
    const isSame = ([id, { count, mentions }]: [string, Counts]) =>
      counts.get(id)?.count === count && counts.get(id)?.mentions === mentions;
    if (next.size === counts.size && [...next].every(isSame)) return;
    counts = next;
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
      for (const { channelId, readSeq } of rows) learn(channelId, readSeq);
      watch?.follow(rows.map(({ channelId }) => channelId).filter((id) => !isClosed(id)));
      noticeMoves();
      changed();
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
    getMoved: () => moved,
    subscribe(listener) {
      listeners.add(listener);
      if (!watch) {
        watch = backend.watch((event) => {
          if (event.type === "read") {
            if (learn(event.channelId, event.seq)) changed();
            const row = rows.find(({ channelId }) => channelId === event.channelId);
            // Only part of it was read, or there is more than we knew of: the server has the count.
            if (!row || isStale(row) || event.seq > row.latestSeq) void load();
            return;
          }
          if (event.type === "meetup") return onClubs();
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
        for (const timer of saveTimers.values()) clearTimeout(timer);
      };
    },
  };

  return {
    store,
    readUpTo,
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
  };
}

export const noCounts = () => NONE;
export const nothingMoved = () => NOTHING_MOVED;
