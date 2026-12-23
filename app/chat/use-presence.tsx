"use client";

import { createContext, type ReactNode, use, useEffect, useSyncExternalStore } from "react";
import type { ChatSource } from "@/lib/source/chat-source";
import type { PresenceState, Present } from "@/lib/source/presence";

const NOBODY: Present = new Map();
const nobody = () => NOBODY;
const PresentContext = createContext<Present>(NOBODY);

/** Who is around in the club on screen, for every avatar below. The viewer is present for as long as this is. */
export function PresenceProvider({ source, clubId, children }: ProviderProps) {
  const { show, subscribe, getPresent } = source.presence;
  useEffect(() => show(clubId ?? null), [show, clubId]);
  return <PresentContext value={useSyncExternalStore(subscribe, getPresent, nobody)}>{children}</PresentContext>;
}
type ProviderProps = { source: ChatSource; clubId: string | undefined; children: ReactNode };

export const usePresent = () => use(PresentContext);

const WORDS = { online: "Online", away: "Away" };
/** Nothing until it is known who is there. The viewer always is, so nobody at all means that. */
export function presenceWord(present: Present, id: string): string | null {
  const state: PresenceState | undefined = present.get(id);
  return present.size === 0 ? null : state ? WORDS[state] : "Offline";
}
