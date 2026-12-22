"use client";

import { useEffect, useState } from "react";
import { ClubView } from "@/app/chat/club-view";
import { type ChatSource, createChatSource } from "@/lib/source/chat-source";
import { createGuestBackend } from "@/lib/source/guest/backend";
import type { GuestData } from "@/lib/source/guest/data";
import { tabVisibility } from "@/lib/source/guest/script";

export function GuestApp() {
  const [loaded, setLoaded] = useState<{ data: GuestData; source: ChatSource } | "failed" | null>(null);

  useEffect(() => {
    const request = new AbortController();
    fetch("/api/guest", { signal: request.signal })
      .then((response) => (response.ok ? (response.json() as Promise<GuestData>) : Promise.reject(response)))
      .then((data) => setLoaded({ data, source: createChatSource(createGuestBackend(data, tabVisibility)) }))
      .catch(() => !request.signal.aborted && setLoaded("failed"));
    return () => request.abort();
  }, []);

  const club = loaded && loaded !== "failed" && loaded.data.clubs.find(({ id }) => id === loaded.data.startClubId);
  if (!club) {
    return (
      <p className="p-8 text-base text-ink-2">
        {loaded === "failed" ? "The demo didn’t load. Reload the page to try again." : "Opening the clubhouse…"}
      </p>
    );
  }
  return (
    <ClubView
      source={loaded.source}
      club={club}
      people={loaded.data.people}
      startChannelId={loaded.data.startChannelId}
    />
  );
}
