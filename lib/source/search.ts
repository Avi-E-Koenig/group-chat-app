import type { SearchFrom, SearchHit, SearchPage } from "../domain/search.ts";
import { searchWords } from "../domain/search.ts";

export type SearchBackend = {
  /** The newest messages of a club that fit, or the next page of them. Nothing for a club they aren't in. */
  searchMessages: (clubId: string, text: string, from: SearchFrom | null) => Promise<SearchPage>;
};

export type SearchView = {
  /**
   * "idle" is before there is anything to look for, and "refused" when it is too much. The results of the last search
   * stay while the next one runs.
   */
  status: "idle" | "refused" | "loading" | "ready" | "failed";
  hits: SearchHit[];
  /** What the results were found with. */
  words: string[];
  hasMore: boolean;
  /** The next page is on its way, or didn't arrive. */
  more: "idle" | "loading" | "failed";
};

export type SearchStore = {
  getView: () => SearchView;
  /** Nothing is kept once the last listener has gone. */
  subscribe: (listener: () => void) => () => void;
  /** Call on every keystroke. It waits until they pause. */
  look: (clubId: string, text: string) => void;
  loadMore: () => void;
  retry: () => void;
};

/** Short enough to answer well within half a second, and long enough to skip most of the letters in between. */
const PAUSE_MS = 150;
const NOTHING: SearchView = { status: "idle", hits: [], words: [], hasMore: false, more: "idle" };

/** `isIn` says whether the viewer is in a conversation, as far as this page knows. */
export function createSearch(backend: SearchBackend, isIn: (channelId: string) => boolean) {
  let view = NOTHING;
  let wanted: { clubId: string; text: string; words: string[] } | null = null;
  /** The last one that was loaded, also when it isn't shown any more. */
  let end: SearchFrom | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  /** Changes with every search, so an answer to an earlier one is ignored. */
  let asked = 0;
  /** The server turned them away there, and `isIn` may not know yet. */
  const refused = new Set<string>();
  const listeners = new Set<() => void>();

  function show(next: Partial<SearchView>) {
    view = { ...view, ...next };
    for (const listener of listeners) listener();
  }

  function forget() {
    clearTimeout(timer);
    asked++;
    wanted = null;
    end = null;
    view = NOTHING;
  }

  async function run() {
    if (!wanted) return;
    const { clubId, text, words } = wanted;
    const mine = ++asked;
    try {
      const page = await backend.searchMessages(clubId, text, null);
      if (mine === asked) put([], page, words);
    } catch {
      // What is on screen would pass for the answer.
      if (mine === asked) show({ status: "failed", hits: [], hasMore: false, more: "idle" });
    }
  }

  function put(before: SearchHit[], { hits, hasMore }: SearchPage, words: string[]) {
    const last = hits.at(-1)?.row;
    if (last) end = { createdAt: last.createdAt, id: last.id };
    // They may have lost one while this was on its way.
    const open = hits.filter(({ channelId }) => isIn(channelId) && !refused.has(channelId));
    show({ status: "ready", hits: [...before, ...open], words, hasMore: hasMore && last !== undefined, more: "idle" });
  }

  const store: SearchStore = {
    getView: () => view,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
        if (listeners.size === 0) forget();
      };
    },
    look(clubId, text) {
      const words = searchWords(text);
      clearTimeout(timer);
      asked++;
      if (!words || words.length === 0) {
        forget();
        return show(words ? {} : { status: "refused" });
      }
      wanted = { clubId, text, words };
      show({ status: "loading", more: "idle" });
      timer = setTimeout(() => void run(), PAUSE_MS);
    },
    retry() {
      if (view.status !== "failed") return;
      show({ status: "loading" });
      void run();
    },
    async loadMore() {
      if (!wanted || view.status !== "ready" || !view.hasMore || view.more === "loading") return;
      const mine = asked;
      show({ more: "loading" });
      try {
        const page = await backend.searchMessages(wanted.clubId, wanted.text, end);
        if (mine === asked) put(view.hits, page, view.words);
      } catch {
        if (mine === asked) show({ more: "failed" });
      }
    },
  };

  return {
    store,
    /** They are no longer in there. */
    drop(channelId: string) {
      refused.add(channelId);
      const hits = view.hits.filter((hit) => hit.channelId !== channelId);
      if (hits.length < view.hits.length) show({ hits });
    },
    /** What `isIn` says of it is up to date again. */
    settle: (channelId: string) => void refused.delete(channelId),
  };
}
