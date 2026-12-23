import { type RefObject, useEffect, useEffectEvent } from "react";

const RETRY_MS = 10_000;

/**
 * Reports `version` once the element is really in front of them: on screen, in a tab they are looking at. Tries again
 * when that didn't arrive. Nothing to report without one.
 */
export function useInView<Version extends string>(
  element: RefObject<HTMLElement | null>,
  version: Version | undefined,
  report: (version: Version) => Promise<boolean>,
) {
  const send = useEffectEvent(report);
  useEffect(() => {
    if (!version || !element.current) return;
    let isInView = false;
    let isSent = false;
    let isOver = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const check = async () => {
      if (isSent || !isInView || document.visibilityState !== "visible") return;
      isSent = true;
      if ((await send(version)) || isOver) return;
      timer = setTimeout(() => {
        isSent = false;
        void check();
      }, RETRY_MS);
    };
    const observer = new IntersectionObserver((entries) => {
      isInView = entries.at(-1)!.isIntersecting;
      void check();
    });
    const onVisible = () => void check();
    observer.observe(element.current);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      isOver = true;
      observer.disconnect();
      document.removeEventListener("visibilitychange", onVisible);
      clearTimeout(timer);
    };
  }, [element, version]);
}
