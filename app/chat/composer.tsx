"use client";

import { Lock, SendHorizontal } from "lucide-react";
import { type KeyboardEvent, useLayoutEffect, useRef, useState } from "react";
import { MAX_BODY } from "@/lib/domain/chat";
import {
  editDraft,
  EMPTY_DRAFT,
  encodeDraft,
  findSearch,
  pickSuggestion,
  suggest,
  type SuggestFrom,
  type Suggestion,
} from "@/lib/domain/draft";
import { Avatar } from "./avatar";

const COUNT_FROM = MAX_BODY - 200;

type Props = {
  to: string;
  suggestFrom: SuggestFrom;
  onSend: (body: string) => void;
  onTyped: () => void;
};

export function Composer({ to, suggestFrom, onSend, onTyped }: Props) {
  const [draft, setDraft] = useState(EMPTY_DRAFT);
  const [caret, setCaret] = useState(0);
  const [active, setActive] = useState(0);
  /** Where the "@" is whose suggestions they closed. */
  const [closedAt, setClosedAt] = useState<number | null>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  /** Where the caret goes after a name was filled in. */
  const nextCaret = useRef<number | null>(null);

  const body = encodeDraft(draft).trim();
  const left = MAX_BODY - body.length;
  const search = findSearch(draft, caret);
  const suggestions = search && search.start !== closedAt ? suggest(search, suggestFrom) : [];
  const isOpen = suggestions.length > 0;
  const chosen = Math.min(active, suggestions.length - 1);

  useLayoutEffect(() => {
    if (nextCaret.current === null) return;
    field.current?.setSelectionRange(nextCaret.current, nextCaret.current);
    nextCaret.current = null;
  }, [draft]);

  function send() {
    if (body === "" || left < 0) return;
    onSend(body);
    setDraft(EMPTY_DRAFT);
    setCaret(0);
    setClosedAt(null);
    field.current?.focus();
  }

  function pick(suggestion: Suggestion) {
    const picked = pickSuggestion(draft, search!, suggestion);
    nextCaret.current = picked.caret;
    setDraft(picked.draft);
    setCaret(picked.caret);
    setActive(0);
    field.current?.focus();
  }

  function onKeyDown(event: KeyboardEvent) {
    // While an input method is composing, Enter picks a word.
    if (event.nativeEvent.isComposing) return;
    if (isOpen && !event.shiftKey) {
      const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
      if (step) {
        event.preventDefault();
        setActive((chosen + step + suggestions.length) % suggestions.length);
        return;
      }
      if (event.key === "Enter" || event.key === "Tab") {
        event.preventDefault();
        pick(suggestions[chosen]!);
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        setClosedAt(search!.start);
        return;
      }
    }
    if (event.key !== "Enter" || event.shiftKey) return;
    event.preventDefault();
    send();
  }

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        send();
      }}
      className="relative px-4 pb-4 tablet:px-6 desktop:px-8"
    >
      {isOpen && (
        <ul
          id="suggestions"
          role="listbox"
          aria-label={search!.sign === "@" ? "People" : "Channels"}
          className="absolute inset-x-4 bottom-full z-10 mb-1 rounded-lg bg-ground p-1.5 shadow-lg ring-1 ring-rule tablet:inset-x-6 tablet:max-w-96 desktop:inset-x-8"
        >
          {suggestions.map((suggestion, index) => (
            <li
              key={suggestion.id}
              id={`suggestion-${index}`}
              role="option"
              aria-selected={index === chosen}
              // Keeps the focus, and a phone's keyboard, where it is.
              onPointerDown={(event) => event.preventDefault()}
              onClick={() => pick(suggestion)}
              className={`flex min-h-11 cursor-pointer items-center gap-2.5 rounded-md px-2.5 text-base tablet:min-h-9 ${
                index === chosen ? "bg-card font-semibold" : "hover:bg-card"
              }`}
            >
              {suggestion.person ? (
                <Avatar person={suggestion.person} className="size-6" />
              ) : suggestion.isPrivate ? (
                <Lock role="img" aria-label="Private:" size={16} strokeWidth={1.75} />
              ) : (
                <span aria-hidden className="w-4 text-center text-club-ink">
                  #
                </span>
              )}
              <span className="truncate">{suggestion.name}</span>
            </li>
          ))}
        </ul>
      )}
      <p role="status" className="sr-only">
        {isOpen
          ? `${suggestions.length} ${suggestions.length === 1 ? "suggestion" : "suggestions"}, up and down to choose`
          : ""}
      </p>
      <div className="flex items-end gap-2 rounded-lg border border-rule-control bg-ground p-1.5 pl-3.5 focus-within:border-club-ink focus-within:ring-1 focus-within:ring-club-ink">
        <textarea
          ref={field}
          rows={1}
          value={draft.text}
          onChange={({ target }) => {
            const next = editDraft(draft, target.value, target.selectionStart);
            setDraft(next);
            setCaret(target.selectionStart);
            setActive(0);
            if (findSearch(next, target.selectionStart)?.start !== closedAt) setClosedAt(null);
            if (target.value.trim()) onTyped();
          }}
          onSelect={({ currentTarget }) => setCaret(currentTarget.selectionStart)}
          onKeyDown={onKeyDown}
          onBlur={() => setClosedAt(search?.start ?? null)}
          aria-label={`Message ${to}`}
          aria-invalid={left < 0}
          aria-describedby={left <= 200 ? "composer-left" : undefined}
          aria-autocomplete="list"
          aria-controls={isOpen ? "suggestions" : undefined}
          aria-activedescendant={isOpen ? `suggestion-${chosen}` : undefined}
          placeholder={`Message ${to}`}
          enterKeyHint="send"
          className="field-sizing-content max-h-40 min-w-0 flex-1 resize-none self-center bg-transparent py-1.5 text-base outline-none placeholder:text-ink-3"
        />
        <button
          type="submit"
          aria-label="Send"
          className="focus-ring grid size-11 shrink-0 place-items-center rounded-md bg-club text-on-club transition-colors duration-180 hover:bg-club-active tablet:size-9"
        >
          <SendHorizontal aria-hidden size={18} strokeWidth={1.75} />
        </button>
      </div>
      {body.length > COUNT_FROM && (
        <p
          id="composer-left"
          role={left < 0 ? "alert" : undefined}
          className={`pt-1.5 text-xs ${left < 0 ? "text-danger" : "text-ink-2"}`}
        >
          {left < 0 ? `${-left} characters too long` : `${left} characters left`}
        </p>
      )}
    </form>
  );
}
