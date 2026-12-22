import { useSyncExternalStore } from "react";
import type { Home } from "@/lib/domain/chat";
import type { ChatSource } from "@/lib/source/chat-source";

/** Their clubs as they are now, also when that changes while the page is open. */
export const useHome = ({ clubs }: ChatSource): Home =>
  useSyncExternalStore(clubs.subscribe, clubs.getHome, clubs.getHome);
