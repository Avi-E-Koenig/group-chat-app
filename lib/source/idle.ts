export const AWAY_AFTER_MS = 5 * 60 * 1000;
/** Not scrolling: a new message scrolls the list by itself, with nobody there. */
const SIGNS = ["pointerdown", "pointermove", "keydown", "wheel", "touchstart", "focus"] as const;

/** Says when nobody has touched this tab for five minutes, and when they are back. */
export function watchIdle(onChange: (isAway: boolean) => void): () => void {
  let last = Date.now();
  let isAway = false;
  let timer: ReturnType<typeof setTimeout>;

  // One timer that looks how long it has been, instead of a new one with every move of the mouse.
  function check() {
    const left = last + AWAY_AFTER_MS - Date.now();
    if (left > 0) {
      timer = setTimeout(check, left);
      return;
    }
    isAway = true;
    onChange(true);
  }
  function active() {
    last = Date.now();
    if (!isAway) return;
    isAway = false;
    check();
    onChange(false);
  }
  const onVisible = () => document.visibilityState === "visible" && active();

  check();
  // Capture: whatever stops an event further down still counts.
  for (const sign of SIGNS) window.addEventListener(sign, active, { capture: true, passive: true });
  document.addEventListener("visibilitychange", onVisible);
  return () => {
    clearTimeout(timer);
    for (const sign of SIGNS) window.removeEventListener(sign, active, { capture: true });
    document.removeEventListener("visibilitychange", onVisible);
  };
}
