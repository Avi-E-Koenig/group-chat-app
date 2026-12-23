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
};

export type ActivityStore = {
  getView: () => ActivityView;
  /** Loads with the first listener. Nothing is kept once the last one has gone. */
  subscribe: (listener: () => void) => () => void;
  loadMore: () => void;
  retry: () => void;
};

type Known = {
  /** Whether the viewer is in a conversation, as far as this page knows. */
  isIn: (channelId: string) => boolean;
  isNew: (item: Activity) => boolean;
};

const NOTHING: ActivityView = { status: "loading", items: [], hasMore: false, more: "idle" };
const RETRY_MS = 5000;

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
  /** The server turned them away there, and `isIn` may not know yet. */
  const refused = new Set<string>();
  const listeners = new Set<() => void>();

  const isOpen = ({ channelId }: Activity) => isIn(channelId) && !refused.has(channelId);

  function show(next: Partial<ActivityView> = {}) {
    view = { ...view, ...next, items: items.filter(isOpen).map((item) => ({ ...item, isNew: isNew(item) })) };
    for (const listener of listeners) listener();
  }

  /** One request at a time, until everything they asked for is here and nothing has changed since. */
  async function run() {
    clearTimeout(timer);
    if (running) return;
    running = true;
    const mine = visit;
    try {
      while (isStale || (loaded < wanted && view.hasMore)) {
        const isAgain = isStale;
        isStale = false;
        // From the start: anything in between may have gone, and a page only says what comes after its first.
        const next = isAgain ? { items: [] as Activity[], end: null, loaded: 0 } : { items, end, loaded };
        let hasMore = true;
        while (hasMore && next.loaded < wanted) {
          const page = await backend.fetchActivity(next.end);
          if (mine !== visit) return;
          const last = page.items.at(-1);
          const ids = new Set(next.items.map(({ id }) => id));
          next.items = [...next.items, ...page.items.filter(({ id }) => !ids.has(id))];
          next.end = last ? { createdAt: last.createdAt, id: last.id } : next.end;
          next.loaded++;
          hasMore = page.hasMore && last !== undefined;
        }
        // They may have lost one while this was on its way.
        items = next.items.filter(isOpen);
        ({ end, loaded } = next);
        show({ status: "ready", hasMore, more: "idle" });
      }
    } catch {
      if (mine !== visit) return;
      const hadMore = view.more === "loading";
      if (hadMore) wanted = Math.max(1, loaded);
      isStale = true;
      show({ status: loaded === 0 ? "failed" : "ready", more: hadMore ? "failed" : view.more });
      // What is on screen may be about something that has gone.
      timer = setTimeout(() => void run(), RETRY_MS);
    } finally {
      if (mine === visit) running = false;
    }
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
      };
    },
    loadMore() {
      if (view.status !== "ready" || !view.hasMore || view.more === "loading") return;
      wanted = loaded + 1;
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
    if (loaded > 0) show();
    void run();
  }

  return {
    store,
    /** Something may be new or gone, or they have read some of it. */
    look,
    /** They are no longer in there. */
    drop(channelId: string) {
      refused.add(channelId);
      items = items.filter((item) => item.channelId !== channelId);
      if (loaded > 0) show();
    },
    /** What `isIn` says of it is up to date again. */
    settle(channelId: string) {
      if (refused.delete(channelId)) look();
    },
  };
}
