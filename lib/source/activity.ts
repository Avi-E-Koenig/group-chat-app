import type { Activity, ActivityFrom, ActivityPage } from "../domain/activity.ts";

export type ActivityBackend = {
  /** What was about the viewer, the newest first, or the next page of it. Only from where they are now. */
  fetchActivity: (from: ActivityFrom | null) => Promise<ActivityPage>;
};

export type ActivityView = {
  status: "loading" | "ready" | "failed";
  /** `isNew` until they have read it where it is. */
  items: (Activity & { isNew: boolean })[];
  hasMore: boolean;
  /** The next page is on its way, or didn't arrive. */
  more: "idle" | "loading" | "failed";
  pages: number;
};

export type ActivityStore = {
  getView: () => ActivityView;
  /** Loads with the first listener. Nothing is kept once the last one has gone. */
  subscribe: (listener: () => void) => () => void;
  loadMore: () => void;
  /** Loads as many pages as they had, when they come back to the list. */
  restore: (pages: number) => void;
  retry: () => void;
};

type Known = {
  /** Whether the viewer is in a conversation, as far as this page knows. */
  isIn: (channelId: string) => boolean;
  isNew: (item: Activity) => boolean;
};

const NOTHING: ActivityView = { status: "loading", items: [], hasMore: false, more: "idle", pages: 0 };
const RETRY_MS = 5000;
/** A busy channel can give hints all the time, and each look reads every page on screen. */
const LOOK_EVERY_MS = 2000;

export function createActivity(backend: ActivityBackend, { isIn, isNew }: Known) {
  let view = NOTHING;
  let items: Activity[] = [];
  /** The last one that was loaded, also when it isn't shown any more. */
  let end: ActivityFrom | null = null;
  /** Pages they asked for, and pages that are here. */
  let wanted = 1;
  let loaded = 0;
  /** What is here may be out of date. */
  let isStale = true;
  let running = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  /** Changes when the last listener leaves, so a late answer is ignored. */
  let visit = 0;
  /** Goes up when they lose a channel, so an answer from before that isn't used. */
  let losses = 0;
  let nextLookAt = 0;
  /** The server turned them away there, and `isIn` may not know yet. */
  const refused = new Set<string>();
  const listeners = new Set<() => void>();

  const isOpen = ({ channelId }: Activity) => isIn(channelId) && !refused.has(channelId);

  function show(next: Partial<ActivityView> = {}) {
    view = {
      ...view,
      ...next,
      pages: loaded,
      items: items.filter(isOpen).map((item) => ({ ...item, isNew: isNew(item) })),
    };
    for (const listener of listeners) listener();
  }

  /** One request at a time, until everything they asked for is here. */
  async function run() {
    clearTimeout(timer);
    if (running) return;
    running = true;
    const mine = visit;
    let failed = false;
    while (!failed && (isStale || (loaded < wanted && view.hasMore))) {
      const lossesBefore = losses;
      const isAgain = isStale;
      isStale = false;
      // From the start: anything in between may have gone, and a page only says what comes after its first.
      const next = isAgain
        ? { items: [] as Activity[], end: null, loaded: 0, hasMore: true }
        : { items, end, loaded, hasMore: true };
      try {
        while (next.hasMore && next.loaded < wanted && losses === lossesBefore) {
          const page = await backend.fetchActivity(next.end);
          if (mine !== visit) return;
          const last = page.items.at(-1);
          const ids = new Set(next.items.map(({ id }) => id));
          next.items = [...next.items, ...page.items.filter(({ id }) => !ids.has(id))];
          next.end = last ? { createdAt: last.createdAt, id: last.id } : next.end;
          next.loaded++;
          next.hasMore = page.hasMore && last !== undefined;
        }
      } catch {
        if (mine !== visit) return;
        failed = true;
      }
      if (losses !== lossesBefore) {
        // It may still have what they lost, also when they are back there by now.
        failed = false;
        isStale = true;
        continue;
      }
      // After a failure, what couldn't be read again goes: it may be about something that has gone.
      const { hasMore } = next.loaded > 0 ? next : view;
      if (next.loaded > 0) ({ items, end, loaded } = next);
      const more = !failed ? "idle" : next.loaded > 0 || view.more === "loading" ? "failed" : view.more;
      show({ status: loaded > 0 ? "ready" : "failed", hasMore, more });
      // The rest of what happened meanwhile can wait its turn.
      if (isStale) break;
    }
    running = false;
    if (failed) isStale = true;
    if (isStale) schedule(failed ? RETRY_MS : 0);
  }

  /** At once when it has been quiet, and otherwise one last look for everything that happens until then. */
  function schedule(atLeast = 0) {
    clearTimeout(timer);
    const wait = Math.max(atLeast, nextLookAt - Date.now());
    const go = () => {
      nextLookAt = Date.now() + LOOK_EVERY_MS;
      void run();
    };
    if (wait > 0) timer = setTimeout(go, wait);
    else go();
  }

  const store: ActivityStore = {
    getView: () => view,
    subscribe(listener) {
      listeners.add(listener);
      if (listeners.size === 1) void run();
      return () => {
        listeners.delete(listener);
        if (listeners.size > 0) return;
        clearTimeout(timer);
        visit++;
        view = NOTHING;
        items = [];
        end = null;
        wanted = 1;
        loaded = 0;
        isStale = true;
        running = false;
        nextLookAt = 0;
      };
    },
    restore(pages) {
      wanted = Math.max(wanted, pages);
      if (listeners.size > 0) void run();
    },
    loadMore() {
      if (view.status !== "ready" || !view.hasMore || view.more === "loading") return;
      wanted = Math.max(wanted, loaded + 1);
      show({ more: "loading" });
      void run();
    },
    retry() {
      if (view.status !== "failed") return;
      show({ status: "loading" });
      void run();
    },
  };

  function look() {
    if (listeners.size === 0) return;
    isStale = true;
    // A running one sees to it afterwards.
    if (!running) schedule();
  }

  return {
    store,
    /** Something in it may be new, changed or gone. */
    look,
    /** They have read some of it. What there is stays the same. */
    refresh: () => void (loaded > 0 && show()),
    /** They are no longer in there. */
    drop(channelId: string) {
      refused.add(channelId);
      losses++;
      items = items.filter((item) => item.channelId !== channelId);
      if (loaded > 0) show();
    },
    /** What `isIn` says of it is up to date again. */
    settle(channelId: string) {
      if (refused.delete(channelId)) look();
    },
  };
}
