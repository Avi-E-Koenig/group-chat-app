import { useSyncExternalStore } from "react";
import type { ChannelView, ChatSource, OpenedChannel } from "@/lib/source/chat-source";

export function useChannel(source: ChatSource, channelId: string): [ChannelView, OpenedChannel] {
  const channel = source.channel(channelId);
  return [useSyncExternalStore(channel.subscribe, channel.getView, channel.getView), channel];
}
