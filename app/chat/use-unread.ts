import { useSyncExternalStore } from "react";
import type { ChatSource } from "@/lib/source/chat-source";
import { type Counts, noCounts } from "@/lib/source/unread";

export const useUnread = ({ unread }: ChatSource): ReadonlyMap<string, Counts> =>
  useSyncExternalStore(unread.subscribe, unread.getCounts, noCounts);
