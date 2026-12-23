"use client";

import { ArrowLeft, X } from "lucide-react";
import { type RefObject, useSyncExternalStore } from "react";
import { bodyText, type Mentionable, parseBody } from "@/lib/domain/body";
import { MAX_PAGE, type Person } from "@/lib/domain/chat";
import type { SuggestFrom } from "@/lib/domain/draft";
import type { ChatSource, ViewMessage } from "@/lib/source/chat-source";
import { Announcer } from "./announcer";
import { MessageList } from "./message-list";
import { StatusLine } from "./status-line";
import { repliesLabel } from "./thread-summary";

type Props = {
  source: ChatSource;
  channelId: string;
  threadId: string;
  /** What the channel is called. */
  label: string;
  /** The message it hangs from, if the channel has it loaded. */
  parent: ViewMessage | undefined;
  people: ReadonlyMap<string, Person>;
  channels: readonly Mentionable[];
  suggestFrom: SuggestFrom;
  /** It lies over the conversation instead of next to it. */
  isOver: boolean;
  frame: RefObject<HTMLElement | null>;
  onClose: () => void;
  onPerson: (id: string) => void;
};

const nothing = () => {};
const never = async () => false;

/** A message and its replies: a column of its own, a panel over the conversation, or on phones the whole screen. */
export function ThreadPanel(props: Props) {
  const { source, channelId, threadId, label, people, channels, suggestFrom, isOver, frame, onClose, onPerson } = props;
  const thread = source.thread(channelId, threadId);
  const view = useSyncExternalStore(thread.subscribe, thread.getView, thread.getView);
  const parent = view.messages[0] ?? (view.status === "loading" ? props.parent : undefined);
  const quote = parent && (parent.deleted ? "Message deleted" : bodyText(parseBody(parent.body, people, channels)));

  return (
    <section
      ref={frame}
      aria-label={quote ? `Thread: replies to ${shorten(quote)}` : "Thread"}
      onKeyDown={(event) => {
        // Escape in a menu or a dialog closes only that.
        if (event.key !== "Escape" || event.defaultPrevented || (event.target as Element).closest("dialog")) return;
        onClose();
      }}
      className="absolute inset-0 z-20 flex min-h-0 flex-col bg-ground text-ink tablet:left-auto tablet:w-thread tablet:shadow-lg wide:static wide:z-auto wide:shrink-0 wide:border-l wide:border-rule wide:shadow-none"
    >
      <header className="flex min-h-14 shrink-0 items-center gap-2 bg-club px-2 text-on-club [--focus-color:var(--accent)] tablet:border-b tablet:border-rule tablet:bg-ground tablet:py-4 tablet:pr-3 tablet:pl-6 tablet:text-ink tablet:[--focus-color:var(--club-ink)]">
        <button
          type="button"
          data-close-thread
          onClick={onClose}
          className="focus-ring grid size-11 shrink-0 place-items-center rounded-md tablet:hidden"
        >
          <ArrowLeft aria-hidden size={20} strokeWidth={1.75} />
          <span className="sr-only">Back to {label}</span>
        </button>
        <div className="min-w-0 flex-1">
          <h2 className="font-display text-[1.5rem] leading-tight font-bold">Thread</h2>
          <p className="truncate text-xs text-on-club-muted tablet:text-ink-2">{label}</p>
        </div>
        <button
          type="button"
          data-close-thread
          aria-label="Close thread"
          title="Close thread"
          onClick={onClose}
          className="focus-ring hidden size-11 shrink-0 place-items-center rounded-md hover:bg-card tablet:grid"
        >
          <X aria-hidden size={20} strokeWidth={1.75} />
        </button>
      </header>
      {view.status === "ready" ? (
        <MessageList
          messages={view.messages}
          viewerId={source.viewerId}
          people={people}
          channels={channels}
          older="none"
          onOlder={nothing}
          unread={view.unread}
          newFrom={view.newFrom}
          onLoadNew={nothing}
          onLook={thread.looked}
          onRetry={nothing}
          onDiscard={nothing}
          onEdit={never}
          onReact={never}
          mayDeleteAny={false}
          onPerson={onPerson}
          // Replying, and changing what was replied, come next.
          isClosed
          suggestFrom={suggestFrom}
          repliesLabel={
            view.hasEarlier
              ? `The latest ${MAX_PAGE} replies`
              : view.count > 0
                ? repliesLabel(view.count)
                : "No replies"
          }
        />
      ) : (
        <p className="flex-1 px-4 py-6 text-base text-ink-2 tablet:px-6">
          {view.status === "loading"
            ? "Loading replies…"
            : "There’s nothing here for you. The message may be gone, or it’s not yours to see."}
        </p>
      )}
      {/* The conversation says the same, unless this lies over it. */}
      {isOver && <StatusLine connection={view.connection} />}
      <Announcer view={view} viewerId={source.viewerId} people={people} channels={channels} />
    </section>
  );
}

const shorten = (text: string) => (text.length > 80 ? `${text.slice(0, 80).trimEnd()}…` : text);
