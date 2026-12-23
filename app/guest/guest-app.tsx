"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { ClubsView } from "@/app/chat/clubs-view";
import { type ChatSource, createChatSource } from "@/lib/source/chat-source";
import { createGuestBackend, meetupsFromNow } from "@/lib/source/guest/backend";
import { watchIdle } from "@/lib/source/idle";
import type { GuestData } from "@/lib/source/guest/data";
import { tabVisibility } from "@/lib/source/guest/script";

export function GuestApp() {
  const [loaded, setLoaded] = useState<{ data: GuestData; source: ChatSource } | "failed" | null>(null);

  useEffect(() => {
    const request = new AbortController();
    fetch("/api/guest", { signal: request.signal })
      .then((response) => (response.ok ? (response.json() as Promise<GuestData>) : Promise.reject(response)))
      .then(meetupsFromNow)
      .then((data) =>
        setLoaded({ data, source: createChatSource(createGuestBackend(data, tabVisibility, watchIdle), data) }),
      )
      .catch(() => !request.signal.aborted && setLoaded("failed"));
    return () => request.abort();
  }, []);

  if (!loaded || loaded === "failed") {
    return (
      <p className="p-8 text-base text-ink-2">
        {loaded === "failed" ? "The demo didn’t load. Reload the page to try again." : "Opening the clubhouse…"}
      </p>
    );
  }
  return (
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
      start={{ clubId: loaded.data.startClubId, channelId: loaded.data.startChannelId }}
    />
  );
}
