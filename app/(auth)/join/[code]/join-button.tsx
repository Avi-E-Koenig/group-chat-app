"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/app/ui/button";
import { type Entry, REFUSALS } from "@/lib/domain/club";

type Props = {
  code: string;
  viewerId: string;
  /** Set when they are in the club already. */
  clubId: string | null;
};

export function JoinButton({ code, viewerId, clubId }: Props) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (clubId) {
    return (
      <p className="text-base">
        You’re already in this club.{" "}
        <Link href={`/app/${clubId}`} className="focus-ring rounded-xs underline underline-offset-4">
          Open it
        </Link>
      </p>
    );
  }

  async function join() {
    if (busy) return;
    setBusy(true);
    setError(null);
    const failed = await send();
    if (!failed) return;
    setBusy(false);
    setError(failed);
  }

  /** What went wrong, or null when they are in. */
  async function send(): Promise<string | null> {
    try {
      const response = await fetch("/api/clubs/join", {
        method: "POST",
        headers: { "x-viewer": viewerId },
        body: JSON.stringify({ code }),
        signal: AbortSignal.timeout(10_000),
      });
      if (response.status === 401) return "You’re signed out. Reload the page and sign in again.";
      if (response.status === 404) return "This link has just been replaced. Ask whoever sent it for the new one.";
      if (!response.ok && response.status !== 409) throw new Error(`Joining answered ${response.status}`);
      const entry = (await response.json()) as Entry;
      if ("refusal" in entry) return REFUSALS[entry.refusal];
      router.replace(`/app/${entry.clubId}`);
      return null;
    } catch {
      return "That didn’t work. Check your connection and try again.";
    }
  }

  return (
    <div className="flex flex-col gap-3">
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
      <Button aria-disabled={busy} onClick={join}>
        {busy ? "Joining…" : "Join the club"}
      </Button>
    </div>
  );
}
