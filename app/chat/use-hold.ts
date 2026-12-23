import { type MouseEvent, type PointerEvent, useEffect, useRef } from "react";

const HOLD_MS = 500;
/** A finger never keeps quite still. Beyond this it is a scroll. */
const SLOP_PX = 10;

/** Handlers for a list whose items can be held on a touch screen. `onHold` gets the element that was held. */
export function useHold(selector: string, onHold: (element: HTMLElement) => void) {
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const start = useRef({ x: 0, y: 0 });
  const isTouch = useRef(false);
  const isInField = useRef(false);
  const cancel = () => clearTimeout(timer.current);
  useEffect(() => () => clearTimeout(timer.current), []);

  return {
    onPointerDown(event: PointerEvent) {
      cancel();
      isTouch.current = event.pointerType === "touch";
      const target = event.target as Element;
      const element = target.closest<HTMLElement>(selector);
      // Holding a field is for its own menu, to paste for example.
      isInField.current = target.closest("textarea, input") !== null;
      if (!isTouch.current || isInField.current || !event.isPrimary || !element) return;
      start.current = { x: event.clientX, y: event.clientY };
      timer.current = setTimeout(() => {
        ignoreRelease();
        onHold(element);
      }, HOLD_MS);
    },
    onPointerMove({ clientX, clientY }: PointerEvent) {
      if (Math.hypot(clientX - start.current.x, clientY - start.current.y) > SLOP_PX) cancel();
    },
    onPointerUp: cancel,
    // The browser took over, to scroll.
    onPointerCancel: cancel,
    onContextMenu(event: MouseEvent) {
      if (isTouch.current && !isInField.current) event.preventDefault();
    },
  };
}

/** Lifting the finger clicks on whatever has appeared below it by then, such as a button of the sheet. */
function ignoreRelease() {
  const done = new AbortController();
  const options = { capture: true, signal: done.signal };
  // The click follows at once, if there is one.
  const onRelease = () => setTimeout(() => done.abort(), 50);
  window.addEventListener("pointerup", onRelease, options);
  window.addEventListener("pointercancel", onRelease, options);
  // The next touch is meant.
  window.addEventListener("pointerdown", () => done.abort(), options);
  window.addEventListener(
    "click",
    (event) => {
      event.preventDefault();
      event.stopPropagation();
    },
    options,
  );
}
