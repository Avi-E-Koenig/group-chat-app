import { useEffect, useSyncExternalStore } from "react";

/** One clock for everything on the screen, so the row and the switcher never disagree. It only moves when it has to. */
let now = 0;
const listeners = new Set<() => void>();

function tick() {
  now = Date.now();
  for (const listener of listeners) listener();
}
const onVisible = () => document.visibilityState === "visible" && tick();

function subscribe(listener: () => void) {
  listeners.add(listener);
  if (listeners.size === 1) {
    now = Date.now();
    // Timers stop while a computer or a phone sleeps.
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", tick);
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size > 0) return;
    document.removeEventListener("visibilitychange", onVisible);
    window.removeEventListener("focus", tick);
  };
}

/** The time, or null on the server. `nextChange` says until when what is shown stays right. */
export function useNow(nextChange: (now: number) => number | null): number | null {
  const shown = useSyncExternalStore(
    subscribe,
    () => (now ||= Date.now()),
    () => null,
  );
  const until = shown === null ? null : nextChange(shown);
  useEffect(() => {
    if (until === null || until === Infinity) return;
    // At once if that has passed: this can be the first look in a while.
    const timer = setTimeout(tick, Math.max(0, until - Date.now()));
    return () => clearTimeout(timer);
    // With `shown`, a timer that ran a little early sets another one.
  }, [until, shown]);
  return shown;
}

export const viewerZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

const never = () => () => {};
/** The same, or null on the server and until the page is ready. */
export const useViewerZone = () => useSyncExternalStore(never, viewerZone, () => null);
