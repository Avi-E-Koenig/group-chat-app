import { useSyncExternalStore } from "react";
import type { ActivityView } from "@/lib/source/activity";
import type { ChatSource } from "@/lib/source/chat-source";

const loading: ActivityView = { status: "loading", items: [], hasMore: false, more: "idle", pages: 0 };

/** Loaded for as long as it is on screen. */
export const useActivity = ({ activity }: ChatSource): ActivityView =>
  useSyncExternalStore(activity.subscribe, activity.getView, () => loading);

const none = () => 0;
export const useNewActivity = ({ unread }: ChatSource): number =>
  useSyncExternalStore(unread.subscribe, unread.getActivity, none);
