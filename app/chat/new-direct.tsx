"use client";

import { useRef, useSyncExternalStore } from "react";
import type { Tally } from "@/lib/domain/badge";
import type { Club, Person } from "@/lib/domain/chat";
import { REFUSALS } from "@/lib/domain/club";
import type { Draft } from "@/lib/domain/draft";
import type { ChatSource } from "@/lib/source/chat-source";
import { Composer } from "./composer";
import { ConversationHeader } from "./conversation-header";
import { DirectTitle } from "./direct-title";
import { MessageList } from "./message-list";
import { QuietUntil } from "./quiet-until";

type Props = {
  source: ChatSource;
  club: Club;
  person: Person;
  people: ReadonlyMap<string, Person>;
  unreadElsewhere: Tally;
  onBack: () => void;
  onList: () => void;
  isListOpen: boolean;
  onSearch: () => void;
  onPerson: (id: string) => void;
  /** They have written something, so the conversation will soon take this one's place. */
  onSend: () => void;
  /** What is in the field, for the conversation to go on with. */
  onDraft: (draft: Draft) => void;
};

/** A conversation that doesn't exist yet. Its first message creates it, so nobody ever sees an empty one. */
export function NewDirect({
  source,
  club,
  person,
  people,
  unreadElsewhere,
  onBack,
  onList,
  isListOpen,
  onSearch,
  onPerson,
  onSend,
  onDraft,
}: Props) {
  const draft = source.draft(club.id, person.id);
  const { messages, refusal } = useSyncExternalStore(draft.subscribe, draft.getView, draft.getView);
  const screen = useRef<HTMLElement>(null);
  const suggestFrom = {
    people,
    memberIds: [source.viewerId, person.id],
    viewerId: source.viewerId,
    channels: club.channels,
  };

  function send(text: string) {
    onSend();
    draft.send(text);
  }
  function discard(key: string) {
    draft.discard(key);
    // The list goes with the last message, and the focus with it.
    if (draft.getView().messages.length === 0) screen.current?.querySelector("textarea")?.focus();
  }

  return (
    <section ref={screen} aria-label={person.name} className="flex min-h-0 min-w-0 flex-1 flex-col bg-ground text-ink">
      <ConversationHeader
        title={<DirectTitle person={person} />}
        unreadElsewhere={unreadElsewhere}
        {...{ onBack, onList, isListOpen, onSearch }}
      />
      <QuietUntil source={source} person={person} />
      {messages.length > 0 ? (
        <MessageList
          messages={messages}
          viewerId={source.viewerId}
          people={people}
          channels={club.channels}
          older="none"
          onOlder={() => {}}
          unread={0}
          isQuiet={false}
          newFrom={null}
          onLoadNew={() => {}}
          onLook={() => {}}
          onRetry={draft.retry}
          onDiscard={discard}
          onEdit={async () => false}
          onDelete={async () => false}
          onReact={async () => false}
          onPerson={onPerson}
          mayDeleteAny={false}
          suggestFrom={suggestFrom}
        />
      ) : (
        <p className="flex flex-1 items-end px-4 py-6 text-base text-ink-2 tablet:px-6 desktop:px-8">
          Only you and {person.name} can read what you write here.
        </p>
      )}
      <p role="alert" className="min-h-7 px-4 text-sm text-danger tablet:px-6 desktop:px-8">
        {refusal && REFUSALS[refusal]}
      </p>
      <Composer to={person.name} suggestFrom={suggestFrom} onSend={send} onDraft={onDraft} autoFocus />
    </section>
  );
}
