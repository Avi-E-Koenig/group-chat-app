import { useSyncExternalStore } from "react";
import type { ChatSource } from "@/lib/source/chat-source";
import { noCounts } from "@/lib/source/unread";

export const useUnread = ({ unread }: ChatSource): ReadonlyMap<string, number> =>
  useSyncExternalStore(unread.subscribe, unread.getCounts, noCounts);
