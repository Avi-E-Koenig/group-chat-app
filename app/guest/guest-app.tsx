"use client";

import { Settings2 } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { ClubsView } from "@/app/chat/clubs-view";
import { NotificationSettings } from "@/app/chat/notification-settings";
import { linkTo, SETTINGS } from "@/app/chat/place";
import { SettingsPage } from "@/app/chat/settings-page";
import { type ChatSource, createChatSource } from "@/lib/source/chat-source";
import { createGuestBackend, meetupsFromNow } from "@/lib/source/guest/backend";
import { watchIdle } from "@/lib/source/idle";
import type { GuestData } from "@/lib/source/guest/data";
import { tabVisibility } from "@/lib/source/guest/script";
import { Arriving } from "./arriving";

const DATA = "/api/guest";

/**
 * So the club doesn't wait for the code below to run. `fetch` takes it over only with this `crossOrigin`. Rendered by
 * a server component instead, React would make every page that links here load it too.
 */
export const PreloadClubs = () => <link rel="preload" as="fetch" href={DATA} crossOrigin="anonymous" />;

export function GuestApp() {
  const [loaded, setLoaded] = useState<{ data: GuestData; source: ChatSource } | "failed" | null>(null);
  const [isRetry, setIsRetry] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const view = useRef<HTMLDivElement>(null);

  // Also runs again when the guest comes back: the page is only hidden meanwhile, and its effects are undone.
  useEffect(() => {
    const request = new AbortController();
    let stopScript = () => {};
    fetch(DATA, { signal: request.signal })
      .then((response) => (response.ok ? (response.json() as Promise<GuestData>) : Promise.reject(response)))
      .then(meetupsFromNow)
      .then((data) => {
        request.signal.throwIfAborted();
        const backend = createGuestBackend(data, tabVisibility, watchIdle);
        stopScript = backend.stopScript;
        setLoaded({ data, source: createChatSource(backend, data) });
        setIsRetry(false);
      })
      .catch(() => {
        if (request.signal.aborted) return;
        setLoaded("failed");
        setIsRetry(false);
      });
    return () => {
      request.abort();
      stopScript();
      setLoaded(null);
    };
  }, [attempt]);

  // Whoever leaves while it is tried again finds it opening as new, too.
  useEffect(() => () => setIsRetry(false), []);

  // "Try again" had the focus and is gone.
  const isOpen = loaded !== null && loaded !== "failed";
  useEffect(() => {
    if (!isOpen || !view.current || attempt === 0 || document.activeElement !== document.body) return;
    const isThere = (element: HTMLElement) => element.getClientRects().length > 0 && !element.closest("[inert]");
    const heading = [...view.current.querySelectorAll("h1")].find(isThere);
    // On a phone, a thread lies over the channel and its title.
    if (!heading) return [...view.current.querySelectorAll<HTMLElement>("[data-close-thread]")].find(isThere)?.focus();
    heading.tabIndex = -1;
    heading.classList.add("outline-none");
    heading.focus();
  }, [isOpen, attempt]);

  function retry() {
    setIsRetry(true);
    setAttempt(attempt + 1);
  }
  if (!loaded || loaded === "failed") {
    return <Arriving state={loaded ?? (isRetry ? "retrying" : "opening")} onRetry={retry} />;
  }
  return (
    <div ref={view} className="contents">
      <ClubsView
        source={loaded.source}
        base="/guest"
        join={
          <p className="text-base text-ink-2">
            Joining a real club takes an account.{" "}
            <Link href="/sign-up" className="focus-ring rounded-xs text-ink underline underline-offset-4">
              Sign up
            </Link>
          </p>
        }
        account={
          <a
            {...linkTo(`/guest/${SETTINGS}`)}
            className="focus-ring flex min-h-11 items-center gap-2.5 rounded-sm px-2.5 text-sm text-on-club hover:bg-club-deep"
          >
            <Settings2 aria-hidden size={18} strokeWidth={1.75} />
            Settings
          </a>
        }
        settings={
          <SettingsPage base="/guest">
            <NotificationSettings source={loaded.source} />
          </SettingsPage>
        }
        start={{ clubId: loaded.data.startClubId, channelId: loaded.data.startChannelId }}
      />
    </div>
  );
}
