export type Visibility = { isVisible: () => boolean; onChange: (listener: () => void) => () => void };

/** Runs each event once, `at` seconds of *visible* time after the start. Hidden time doesn't count. */
export function playScript<Event extends { at: number }>(
  events: readonly Event[],
  play: (event: Event) => void,
  visibility: Visibility,
): () => void {
  const queue = events.toSorted((a, b) => a.at - b.at);
  let elapsed = 0;
  let resumedAt: number | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;

  function schedule() {
    const next = queue[0];
    if (!next || resumedAt === null) return;
    const played = elapsed + Date.now() - resumedAt;
    timer = setTimeout(
      () => {
        queue.shift();
        play(next);
        if (queue.length === 0) stopListening();
        schedule();
      },
      Math.max(0, next.at * 1000 - played),
    );
  }

  function update() {
    if (visibility.isVisible() === (resumedAt !== null)) return;
    if (resumedAt === null) {
      resumedAt = Date.now();
      schedule();
    } else {
      clearTimeout(timer);
      elapsed += Date.now() - resumedAt;
      resumedAt = null;
    }
  }

  const stopListening = visibility.onChange(update);
  update();
  return () => {
    clearTimeout(timer);
    stopListening();
  };
}

export const tabVisibility: Visibility = {
  isVisible: () => document.visibilityState === "visible",
  onChange(listener) {
    document.addEventListener("visibilitychange", listener);
    return () => document.removeEventListener("visibilitychange", listener);
  },
};
