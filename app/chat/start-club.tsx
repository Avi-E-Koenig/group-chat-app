"use client";

import type { ReactNode } from "react";
import { REFUSALS } from "@/lib/domain/club";
import type { ClubsStore } from "@/lib/source/clubs";
import { ClubForm } from "./club-form";

type Props = {
  clubs: ClubsStore;
  /** They aren't in any club yet. */
  isFirst: boolean;
  onCreated: (clubId: string) => void;
  /** How to get into a club that exists. */
  join: ReactNode;
};

export function StartClub({ clubs, isFirst, onCreated, join }: Props) {
  return (
    <div className="flex w-full max-w-105 flex-col gap-10">
      <section className="flex flex-col gap-5">
        <h1 className="font-display text-display-lg">Start a club</h1>
        <p className="text-base text-ink-2">
          {isFirst && "You’re not in a club yet. "}
          It opens with one channel, #general, that everyone who joins can read.
        </p>
        <ClubForm
          submit="Start the club"
          busy="Starting…"
          onSubmit={async (details) => {
            const entry = await clubs.create(details);
            if (!entry) return "We couldn’t confirm that. If the club isn’t in your list, try again.";
            if ("refusal" in entry) return REFUSALS[entry.refusal];
            onCreated(entry.clubId);
            return null;
          }}
        />
      </section>
      <section className="flex flex-col gap-3 border-t border-rule pt-8">
        <h2 className="font-display text-display-md">Join a club</h2>
        {join}
      </section>
    </div>
  );
}
