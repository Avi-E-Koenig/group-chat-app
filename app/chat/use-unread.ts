import { useSyncExternalStore } from "react";
import type { ChatSource } from "@/lib/source/chat-source";
import { type Counts, noCounts, nothingMoved } from "@/lib/source/unread";

export const useUnread = ({ unread }: ChatSource): ReadonlyMap<string, Counts> =>
  useSyncExternalStore(unread.subscribe, unread.getCounts, noCounts);

export const useMoved = ({ unread }: ChatSource): ReadonlyMap<string, number> =>
  useSyncExternalStore(unread.subscribe, unread.getMoved, nothingMoved);
