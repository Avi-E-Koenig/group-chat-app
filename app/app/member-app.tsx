"use client";

import { useState } from "react";
import { ClubsView } from "@/app/chat/clubs-view";
import { useHome } from "@/app/chat/use-home";
import type { Home, Person } from "@/lib/domain/chat";
import { createChatSource } from "@/lib/source/chat-source";
import { createMemberBackend } from "@/lib/source/member/backend";
import { OwnRow } from "./own-row";
import { PasteInvite } from "./paste-invite";
import { Settings } from "./settings";

/** A full page load, so nothing from this account stays in memory. The server decides where they belong now. */
const leave = () => window.location.replace("/app");

type Props = { viewer: Person; email: string; home: Home; photosOn: boolean };

export function MemberApp({ viewer: opened, email, home, photosOn }: Props) {
  const [source] = useState(() =>
    createChatSource(createMemberBackend({ viewerId: opened.id, onSignedOut: leave, photosOn }), home),
  );
  // As they are now: the name may have changed since the page was opened, here or on another device.
  const viewer = useHome(source).people.find(({ id }) => id === opened.id) ?? opened;
  return (
    <ClubsView
      source={source}
      base="/app"
      join={<PasteInvite />}
      account={<OwnRow viewer={viewer} />}
      settings={<Settings viewer={viewer} email={email} source={source} />}
    />
  );
}
