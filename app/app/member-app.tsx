"use client";

import { useState } from "react";
import { ClubView } from "@/app/chat/club-view";
import type { Club, Person } from "@/lib/domain/chat";
import { createChatSource } from "@/lib/source/chat-source";
import { createMemberBackend } from "@/lib/source/member/backend";
import { edit, remove, send } from "./actions";
import { SignOut } from "./sign-out";

/** A full page load, so nothing from this account stays in memory. The server decides where they belong now. */
const leave = () => window.location.replace("/app");

export function MemberApp({ viewer, club, people }: { viewer: Person; club: Club; people: Person[] }) {
  const [source] = useState(() =>
    createChatSource(createMemberBackend({ viewerId: viewer.id, send, edit, remove, onSignedOut: leave })),
  );
  return (
    <ClubView
      source={source}
      club={club}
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
