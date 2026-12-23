/** Online while the app is open somewhere, and away once nobody has touched it for a while. Everyone else is offline. */
export type PresenceState = "online" | "away";
/** By person, whoever came last first. */
export type Present = ReadonlyMap<string, PresenceState>;

export type PresenceBackend = {
  /**
   * The viewer shows up in every club from `follow`, and hears about the one in `shown`. It reports nothing while it
   * doesn't know, so what was there last stays. Each call replaces the earlier one.
   */
  watchPresence: (listen: (clubId: string, present: Present) => void) => {
    follow: (clubIds: string[], shown: string | null) => void;
    stop: () => void;
  };
};

export type PresenceStore = {
  /** Those in the club from `show`. The same object until something changes. */
  getPresent: () => Present;
  /** The viewer is present for as long as someone listens. */
  subscribe: (listener: () => void) => () => void;
  /** The club on screen. */
  show: (clubId: string | null) => void;
};

/** Ably has already waited 15 seconds when a connection drops, so together it's about 30. */
export const GRACE_MS = 15_000;
const NOBODY: Present = new Map();

/** `clubIds` are the viewer's clubs now. */
export function createPresence(backend: PresenceBackend, clubIds: () => string[]) {
  const listeners = new Set<() => void>();
  /** People who are gone, but may only be reloading. */
  const leaving = new Map<string, ReturnType<typeof setTimeout>>();
  let present = NOBODY;
  let shown: string | null = null;
  /** The first report of a club says who is there, and nobody has left before it. */
  let isKnown = false;
  let watch: ReturnType<PresenceBackend["watchPresence"]> | null = null;

  function set(next: Present) {
    // The order counts too.
    if (JSON.stringify([...next]) === JSON.stringify([...present])) return;
    present = next;
    for (const listener of listeners) listener();
  }

  function forget() {
    for (const timer of leaving.values()) clearTimeout(timer);
    leaving.clear();
    isKnown = false;
    set(NOBODY);
  }

  function hear(clubId: string, latest: Present) {
    if (clubId !== shown) return;
    const next = new Map(latest);
    for (const [id, state] of isKnown ? present : NOBODY) {
      if (latest.has(id)) continue;
      next.set(id, state);
      if (leaving.has(id)) continue;
      const drop = () => {
        leaving.delete(id);
        set(new Map([...present].filter(([other]) => other !== id)));
      };
      leaving.set(id, setTimeout(drop, GRACE_MS));
    }
    for (const id of latest.keys()) {
      clearTimeout(leaving.get(id));
      leaving.delete(id);
    }
    isKnown = true;
    set(next);
  }

  function follow() {
    const ids = clubIds();
    if (shown !== null && !ids.includes(shown)) forget();
    watch?.follow(ids, shown !== null && ids.includes(shown) ? shown : null);
  }

  const store: PresenceStore = {
    getPresent: () => present,
    subscribe(listener) {
      listeners.add(listener);
      if (!watch) {
        watch = backend.watchPresence(hear);
        follow();
      }
      return () => {
        listeners.delete(listener);
        if (listeners.size > 0) return;
        watch?.stop();
        watch = null;
        forget();
      };
    },
    show(clubId) {
      if (clubId === shown) return;
      shown = clubId;
      forget();
      follow();
    },
  };

  /** `follow` again when they have joined or lost a club. */
  return { store, follow };
}
