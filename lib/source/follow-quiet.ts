const MINUTE = 60_000;

/**
 * Asks until when someone is quiet: now, every minute while the tab is visible, and when they come back to it. Nothing
 * tells anyone that someone else's quiet hours have begun. Returns how to stop.
 */
export function followQuiet(ask: () => Promise<string | null>, tell: (until: number | null) => void): () => void {
  let latest = 0;
  async function look() {
    if (document.visibilityState !== "visible") return;
    const mine = ++latest;
    try {
      const until = await ask();
      // A slow answer may come after a newer one.
      if (mine === latest) tell(until === null ? null : Date.parse(until));
    } catch {
      // What was known stays until it ends by itself.
    }
  }
  void look();
  const timer = setInterval(look, MINUTE);
  document.addEventListener("visibilitychange", look);
  return () => {
    latest = Infinity;
    clearInterval(timer);
    document.removeEventListener("visibilitychange", look);
  };
}
