"use client";

import { ImagePlus, Lock, SendHorizontal } from "lucide-react";
import { type KeyboardEvent, useEffect, useEffectEvent, useId, useLayoutEffect, useRef, useState } from "react";
import { MAX_BODY } from "@/lib/domain/chat";
import {
  type Draft,
  decodeDraft,
  editDraft,
  EMPTY_DRAFT,
  encodeDraft,
  findSearch,
  pickSuggestion,
  suggest,
  type SuggestFrom,
  type Suggestion,
} from "@/lib/domain/draft";
import { IMAGE_TYPES } from "@/lib/domain/image-type";
import type { NewPhoto } from "@/lib/source/photos";
import { Avatar } from "./avatar";
import { ChosenPhotos, useChosenPhotos } from "./composer-photos";

/** Under a message: "Try again", "Save" and the like. */
export const LINK_BUTTON = "focus-ring min-h-11 rounded-xs underline underline-offset-4 tablet:min-h-8";
const COUNT_FROM = MAX_BODY - 200;

type Props = {
  /** Where the message goes. Left out in a thread, whose column is narrower. */
  to?: string;
  suggestFrom: SuggestFrom;
  onSend: (body: string, photos: NewPhoto[]) => void;
  /** Not while they are switched off, nor before a conversation exists. */
  canAddPhotos?: boolean;
  onTyped?: () => void;
  /** Where it goes is still loading. What they send meanwhile stays in the field, and goes once it is there. */
  isWaiting?: boolean;
  autoFocus?: boolean;
  /** What they had already written in the field that this one replaces. */
  initial?: Draft;
  /** Every change, to be able to pass it on like that. */
  onDraft?: (draft: Draft) => void;
  /** Turns it into the form that changes a sent message. `onSave` says whether it worked. */
  editing?: { body: string; mayBeEmpty: boolean; onSave: (body: string) => Promise<boolean>; onClose: () => void };
};

export function Composer({
  to,
  suggestFrom,
  onSend,
  canAddPhotos = false,
  onTyped,
  isWaiting = false,
  autoFocus,
  initial = EMPTY_DRAFT,
  onDraft,
  editing,
}: Props) {
  const [draft, setDraft] = useState(() =>
    editing ? decodeDraft(editing.body, suggestFrom.people, suggestFrom.channels) : initial,
  );
  const [saving, setSaving] = useState<"no" | "saving" | "failed">("no");
  const id = useId();
  const label = to === undefined ? "Reply in this thread" : `Message ${to}`;
  const [caret, setCaret] = useState(initial.text.length);
  const [active, setActive] = useState(0);
  /** Where the "@" is whose suggestions they closed. */
  const [closedAt, setClosedAt] = useState<number | null>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const form = useRef<HTMLFormElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  /** They pressed Send while it or a photo wasn't ready, and changed nothing since. */
  const isQueued = useRef(false);
  const photos = useChosenPhotos(canAddPhotos, form, () => (isQueued.current = false));
  const mustWait = isWaiting || photos.isPreparing;
  /** Where the caret goes after a name was filled in. */
  const nextCaret = useRef<number | null>(initial.text.length || null);

  const body = encodeDraft(draft).trim();
  const left = MAX_BODY - body.length;
  const search = findSearch(draft, caret);
  const suggestions = search && search.start !== closedAt ? suggest(search, suggestFrom) : [];
  const isOpen = suggestions.length > 0;
  const chosen = Math.min(active, suggestions.length - 1);

  useEffect(() => {
    if (autoFocus) field.current?.focus();
  }, [autoFocus]);
  useLayoutEffect(() => {
    if (nextCaret.current === null) return;
    field.current?.setSelectionRange(nextCaret.current, nextCaret.current);
    nextCaret.current = null;
  }, [draft]);

  const isEditing = editing !== undefined;
  useEffect(() => {
    if (!isEditing) return;
    field.current?.focus();
    field.current?.setSelectionRange(field.current.value.length, field.current.value.length);
  }, [isEditing]);

  async function save({ body: before, onSave, onClose }: NonNullable<Props["editing"]>) {
    if (body === before) return onClose();
    setSaving("saving");
    const saved = await onSave(body);
    // They may have gone on to another message meanwhile.
    if (!field.current) return;
    if (saved) onClose();
    else setSaving("failed");
  }

  function change(next: Draft) {
    isQueued.current = false;
    setDraft(next);
    onDraft?.(next);
  }

  function send() {
    if (left < 0 || saving === "saving") return;
    if (body === "" && photos.chosen.length === 0 && !editing?.mayBeEmpty) return;
    if (mustWait) {
      isQueued.current = true;
      return photos.forgetProblem();
    }
    if (editing) return void save(editing);
    onSend(body, photos.take());
    change(EMPTY_DRAFT);
    setCaret(0);
    setClosedAt(null);
    field.current?.focus();
  }

  const sendQueued = useEffectEvent(() => {
    // Without the photo that didn't work, it may not be what they want to send.
    if (isQueued.current && !photos.problem) send();
    isQueued.current = false;
  });
  useEffect(() => {
    if (!mustWait) sendQueued();
  }, [mustWait]);

  function pick(suggestion: Suggestion) {
    const picked = pickSuggestion(draft, search!, suggestion);
    nextCaret.current = picked.caret;
    change(picked.draft);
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
    // Around a thread, it would close that and the photos with it.
    if (event.key === "Escape" && photos.chosen.length > 0) return event.preventDefault();
    if (event.key === "Escape" && editing) {
      event.preventDefault();
      editing.onClose();
      return;
    }
    if (event.key !== "Enter" || event.shiftKey) return;
    event.preventDefault();
    send();
  }

  return (
    <form
      ref={form}
      onPaste={(event) => {
        const { files, types } = event.clipboardData;
        // Copied from a document, there is often a picture of the text too.
        if (!canAddPhotos || files.length === 0 || types.includes("text/plain")) return;
        event.preventDefault();
        photos.add([...files]);
      }}
      onSubmit={(event) => {
        event.preventDefault();
        send();
      }}
      className={editing ? "relative py-1" : `relative px-4 pb-4 tablet:px-6 ${to === undefined ? "" : "desktop:px-8"}`}
    >
      {isOpen && (
        <ul
          id={`${id}-list`}
          role="listbox"
          aria-label={search!.sign === "@" ? "People" : "Channels"}
          className={`absolute bottom-full z-10 mb-1 rounded-lg bg-ground p-1.5 shadow-lg ring-1 ring-rule tablet:max-w-96 ${editing ? "inset-x-0" : `inset-x-4 tablet:inset-x-6 ${to === undefined ? "" : "desktop:inset-x-8"}`}`}
        >
          {suggestions.map((suggestion, index) => (
            <li
              key={suggestion.id}
              id={`${id}-${index}`}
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
      <div
        className={`focus-frame rounded-lg border bg-ground p-1.5 pl-3.5 focus-within:border-club-ink focus-within:ring-1 focus-within:ring-club-ink ${
          photos.isOver ? "border-dashed border-club-ink" : "border-rule-control"
        }`}
      >
        {photos.isOver && <p className="py-2 text-sm-strong text-club-ink">Drop your photos to add them</p>}
        {photos.chosen.length > 0 && <ChosenPhotos photos={photos} onDone={() => field.current?.focus()} />}
        <div className="flex items-end gap-2">
          <textarea
            ref={field}
            rows={1}
            value={draft.text}
            onChange={({ target }) => {
              const next = editDraft(draft, target.value, target.selectionStart);
              change(next);
              setCaret(target.selectionStart);
              setActive(0);
              if (findSearch(next, target.selectionStart)?.start !== closedAt) setClosedAt(null);
              if (target.value.trim()) onTyped?.();
            }}
            onSelect={({ currentTarget }) => setCaret(currentTarget.selectionStart)}
            onKeyDown={onKeyDown}
            onBlur={() => setClosedAt(search?.start ?? null)}
            aria-label={editing ? "Edit message" : label}
            aria-invalid={left < 0}
            aria-describedby={left <= 200 ? `${id}-left` : undefined}
            aria-autocomplete="list"
            aria-controls={isOpen ? `${id}-list` : undefined}
            aria-activedescendant={isOpen ? `${id}-${chosen}` : undefined}
            placeholder={label}
            enterKeyHint="send"
            className="field-sizing-content max-h-40 min-w-0 flex-1 resize-none self-center bg-transparent py-1.5 text-base outline-none placeholder:text-ink-3"
          />
          {canAddPhotos && (
            <>
              <input
                ref={picker}
                type="file"
                multiple
                hidden
                accept={IMAGE_TYPES.join()}
                onChange={({ target }) => {
                  photos.add([...target.files!]);
                  // Or choosing the same one again would do nothing.
                  target.value = "";
                  field.current?.focus();
                }}
              />
              <button
                type="button"
                aria-label="Add photos"
                title="Add photos"
                onClick={() => picker.current?.click()}
                className="focus-ring grid size-11 shrink-0 place-items-center rounded-md text-ink-2 hover:bg-card tablet:size-9"
              >
                <ImagePlus aria-hidden size={20} strokeWidth={1.75} />
              </button>
            </>
          )}
          {!editing && (
            <button
              type="submit"
              aria-label="Send"
              className="focus-ring grid size-11 shrink-0 place-items-center rounded-md bg-club text-on-club transition-colors duration-180 hover:bg-club-active tablet:size-9"
            >
              <SendHorizontal aria-hidden size={18} strokeWidth={1.75} />
            </button>
          )}
        </div>
      </div>
      <p role="alert" className={photos.problem ? "pt-1.5 text-sm text-danger" : "sr-only"}>
        {photos.problem}
      </p>
      {editing && (
        <div className="flex flex-wrap items-center gap-x-4 pt-1 text-sm-strong">
          <button type="submit" aria-disabled={saving === "saving"} className={LINK_BUTTON}>
            {saving === "saving" ? "Saving…" : "Save"}
          </button>
          <button type="button" onClick={editing.onClose} className={LINK_BUTTON}>
            Cancel
          </button>
          {saving === "failed" && (
            <p role="alert" className="text-danger">
              Not saved. Try again.
            </p>
          )}
        </div>
      )}
      {body.length > COUNT_FROM && (
        <p
          id={`${id}-left`}
          role={left < 0 ? "alert" : undefined}
          className={`pt-1.5 text-xs ${left < 0 ? "text-danger" : "text-ink-2"}`}
        >
          {left < 0 ? `${-left} characters too long` : `${left} characters left`}
        </p>
      )}
    </form>
  );
}
