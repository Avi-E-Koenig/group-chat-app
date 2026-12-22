"use client";

import { useState } from "react";
import { ClubsView } from "@/app/chat/clubs-view";
import type { Club, Person } from "@/lib/domain/chat";
import { createChatSource } from "@/lib/source/chat-source";
import { createMemberBackend } from "@/lib/source/member/backend";
import { SignOut } from "./sign-out";

/** A full page load, so nothing from this account stays in memory. The server decides where they belong now. */
const leave = () => window.location.replace("/app");

export function MemberApp({ viewer, clubs, people }: { viewer: Person; clubs: Club[]; people: Person[] }) {
  const [source] = useState(() => createChatSource(createMemberBackend({ viewerId: viewer.id, onSignedOut: leave })));
  return (
    <ClubsView
      source={source}
      clubs={clubs}
      base="/app"
      people={people}
      account={
        <div className="flex items-center justify-between gap-3 text-on-club">
          <p className="min-w-0 truncate text-sm">
            <span className="sr-only">Signed in as </span>
            <span className="font-semibold">{viewer.name}</span>
          </p>
          <SignOut />
        </div>
      }
    />
  );
}
