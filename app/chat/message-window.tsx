import { useSyncExternalStore } from "react";
import type { ChatSource } from "@/lib/source/chat-source";
import { LINK_BUTTON } from "./composer";
import { MessageList, type MessageListProps } from "./message-list";

/** The same whether it was deleted, isn't theirs to see or never was. */
export const NO_MESSAGE = "This message isn’t available";
export const NO_MESSAGE_WHY = "It may have been deleted, or it’s somewhere you’re not in.";

type Shared =
  | "viewerId"
  | "people"
  | "channels"
  | "mayDeleteAny"
  | "onPerson"
  | "isClosed"
  | "suggestFrom"
  | "threads"
  | "loadCardImage";
type Props = Pick<MessageListProps, Shared | "repliesLabel"> & {
  source: ChatSource;
  channelId: string;
  /** The thread it is in. */
  threadId?: string;
  messageId: string;
  /** Back to the conversation as it is now. */
  onLatest: () => void;
};

const nothing = () => {};

/** An earlier message among its neighbors. Looking at them doesn't count as reading the conversation. */
export function MessageWindow({ source, channelId, threadId, messageId, onLatest, ...list }: Props) {
  const opened = source.window(channelId, messageId, threadId);
  const view = useSyncExternalStore(opened.subscribe, opened.getView, opened.getView);

  if (view.status === "loading") {
    return <p className="flex-1 px-4 py-6 text-base text-ink-2 tablet:px-6 desktop:px-8">Loading messages…</p>;
  }
  if (view.status === "missing") {
    return (
      <div className="flex-1 px-4 py-6 text-base text-ink-2 tablet:px-6 desktop:px-8">
        <p role="alert">
          <strong className="block text-base-strong text-ink">{NO_MESSAGE}</strong> {NO_MESSAGE_WHY}
        </p>
        {/* Whatever they chose it with may be gone, and the focus with it. */}
        <button
          type="button"
          autoFocus
          onClick={onLatest}
          className={`${LINK_BUTTON} mt-2 text-sm-strong text-club-ink`}
        >
          Go to the latest messages
        </button>
      </div>
    );
  }
  return (
    <MessageList
      {...list}
      messages={view.messages}
      older={view.older}
      onOlder={opened.loadOlder}
      part={{ target: view.target, newer: view.newer, onNewer: opened.loadNewer, onLatest }}
      unread={0}
      newFrom={null}
      isQuiet={false}
      onLoadNew={nothing}
      onLook={nothing}
      onRetry={opened.retry}
      onDiscard={opened.discard}
      onEdit={opened.edit}
      onDelete={opened.remove}
      onReact={opened.react}
    />
  );
}
