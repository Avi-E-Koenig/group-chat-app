"use client";

import { SendHorizontal } from "lucide-react";
import { type KeyboardEvent, useRef, useState } from "react";
import { MAX_BODY } from "@/lib/domain/chat";

const COUNT_FROM = MAX_BODY - 200;

export function Composer({ to, onSend, onTyped }: { to: string; onSend: (body: string) => void; onTyped: () => void }) {
  const [body, setBody] = useState("");
  const field = useRef<HTMLTextAreaElement>(null);
  const left = MAX_BODY - body.trim().length;

  function send() {
    if (body.trim() === "" || left < 0) return;
    onSend(body);
    setBody("");
    field.current?.focus();
  }

  function onKeyDown(event: KeyboardEvent) {
    // While an input method is composing, Enter picks a word.
    if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
    event.preventDefault();
    send();
  }

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        send();
      }}
      className="px-4 pb-4 tablet:px-6 desktop:px-8"
    >
      <div className="flex items-end gap-2 rounded-lg border border-rule-control bg-ground p-1.5 pl-3.5 focus-within:border-club-ink focus-within:ring-1 focus-within:ring-club-ink">
        <textarea
          ref={field}
          rows={1}
          value={body}
          onChange={(event) => {
            setBody(event.target.value);
            if (event.target.value.trim()) onTyped();
          }}
          onKeyDown={onKeyDown}
          aria-label={`Message ${to}`}
          aria-invalid={left < 0}
          aria-describedby={left <= 200 ? "composer-left" : undefined}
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
