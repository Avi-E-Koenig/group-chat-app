import { usePathname, useSearchParams } from "next/navigation";
import { type KeyboardEvent, type MouseEvent, useEffect, useRef, useState } from "react";

/** The same widths as `tablet` up to `desktop` in the theme. */
const OVERLAY = "(min-width: 47.5rem) and (max-width: 68.7499rem)";

/** The channel list over the conversation, at widths where they don't fit side by side. */
export function useListOverlay() {
  const here = `${usePathname()}?${useSearchParams()}`;
  /** Where they were when they opened it. Going anywhere else closes it. */
  const [openedAt, setOpenedAt] = useState<string | null>(null);
  const isListOpen = openedAt === here;
  const main = useRef<HTMLElement>(null);
  const list = useRef<HTMLElement>(null);
  const closeList = () => setOpenedAt(null);

  useEffect(() => {
    if (!isListOpen) return;
    const items = list.current;
    (items?.querySelector<HTMLElement>("[aria-current=page]") ?? items?.querySelector("button"))?.focus();
    const width = window.matchMedia(OVERLAY);
    const onWidth = () => setOpenedAt(null);
    width.addEventListener("change", onWidth);
    const frame = main.current;
    return () => {
      width.removeEventListener("change", onWidth);
      // After React has put the page back together: what had the focus may be hidden or gone by then.
      requestAnimationFrame(() => {
        const { activeElement } = document;
        const isLost = !activeElement || activeElement === document.body || items?.contains(activeElement);
        if (isLost) frame?.querySelector<HTMLElement>("[data-list-button]")?.focus();
      });
    };
  }, [isListOpen]);

  return {
    isListOpen,
    openList: () => setOpenedAt(here),
    closeList,
    main,
    list,
    listHandlers: {
      onKeyDown(event: KeyboardEvent) {
        // Escape in a dialog that was opened from the list closes only the dialog.
        if (event.key === "Escape" && !(event.target as Element).closest("dialog")) closeList();
      },
      onClick(event: MouseEvent) {
        // Any other link closes it by going there. Closing first would give the focus to a button that is about to go.
        if ((event.target as Element).closest("a[aria-current]")) closeList();
      },
    },
  };
}
