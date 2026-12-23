import { useCallback, useSyncExternalStore } from "react";

/** The theme's breakpoints, for what CSS alone can't decide. */
export const TABLET = "(min-width: 47.5rem)";
export const WIDE = "(min-width: 80rem)";

/** False on the server. */
export function useMedia(query: string): boolean {
  const subscribe = useCallback(
    (listener: () => void) => {
      const media = window.matchMedia(query);
      media.addEventListener("change", listener);
      return () => media.removeEventListener("change", listener);
    },
    [query],
  );
  return useSyncExternalStore(
    subscribe,
    () => window.matchMedia(query).matches,
    () => false,
  );
}
