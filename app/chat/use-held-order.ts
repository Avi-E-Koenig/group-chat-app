import { type FocusEvent, useState } from "react";
import { holdOrder } from "./list-order";

/** Nothing moves away from under a pointer or the keyboard's focus. It catches up once both have left. */
export function useHeldOrder(wanted: string[]) {
  const [isPointerIn, setPointerIn] = useState(false);
  const [hasFocus, setFocus] = useState(false);
  const [shown, setShown] = useState(wanted);
  const next = isPointerIn || hasFocus ? holdOrder(shown, wanted) : wanted;
  if (next.join() !== shown.join()) setShown(next);
  return {
    order: next,
    handlers: {
      // A tap has no "leave" of its own that comes at once.
      onPointerEnter: (event: { pointerType: string }) => event.pointerType === "mouse" && setPointerIn(true),
      onPointerLeave: () => setPointerIn(false),
      onFocus: () => setFocus(true),
      onBlur: (event: FocusEvent) => !event.currentTarget.contains(event.relatedTarget) && setFocus(false),
    },
  };
}
