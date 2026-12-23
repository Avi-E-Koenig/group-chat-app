import { useSyncExternalStore } from "react";
import type { ChatSource } from "@/lib/source/chat-source";
import { type Counts, noCounts, nothingMoved, noThreads, type ThreadCounts } from "@/lib/source/unread";

export const useUnread = ({ unread }: ChatSource): ReadonlyMap<string, Counts> =>
  useSyncExternalStore(unread.subscribe, unread.getCounts, noCounts);

/** By the message they hang from. */
export const useUnreadThreads = ({ unread }: ChatSource): ReadonlyMap<string, ThreadCounts> =>
  useSyncExternalStore(unread.subscribe, unread.getThreads, noThreads);

export const useMoved = ({ unread }: ChatSource): ReadonlyMap<string, number> =>
  useSyncExternalStore(unread.subscribe, unread.getMoved, nothingMoved);
