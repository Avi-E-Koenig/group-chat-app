"use client";

import { Search } from "lucide-react";
import { type KeyboardEvent, useDeferredValue, useMemo, useRef, useState } from "react";
import type { Emoji } from "@/lib/domain/emoji";
import { useEmoji } from "./use-emoji";

type Props = {
  onPick: (emoji: string) => void;
  /** Not in a sheet, where it would bring up the phone's keyboard. */
  autoFocus?: boolean;
};

/** Search on top and a grid below it, which is one Tab stop: the arrow keys move inside. */
export function EmojiPicker({ onPick, autoFocus = false }: Props) {
  const { list, failed } = useEmoji(true);
  const [query, setQuery] = useState("");
  const search = useDeferredValue(query.trim());
  const [active, setActive] = useState<string | null>(null);
  const grid = useRef<HTMLDivElement>(null);
  const groups = useMemo(() => {
    if (!list) return [];
    if (search === "") return list.EMOJI_GROUPS;
    const found = list.searchEmoji(search);
    return found.length > 0 ? [{ name: "Results", emoji: found }] : [];
  }, [list, search]);
  const first = groups[0]?.emoji[0]?.emoji;
  const stop = groups.some(({ emoji }) => emoji.some((item) => item.emoji === active)) ? active : first;

  function onGridKey(event: KeyboardEvent<HTMLDivElement>) {
    const buttons = [...event.currentTarget.querySelectorAll<HTMLElement>("button")];
    const index = buttons.indexOf(event.target as HTMLElement);
    if (index === -1) return;
    const next = {
      ArrowLeft: () => buttons[index - 1],
      ArrowRight: () => buttons[index + 1],
      ArrowUp: () => beside(buttons, index, -1) ?? field.current,
      ArrowDown: () => beside(buttons, index, 1),
      Home: () => buttons[0],
      End: () => buttons.at(-1),
    }[event.key];
    if (!next) return;
    event.preventDefault();
    next()?.focus();
  }

  const field = useRef<HTMLInputElement>(null);
  return (
    <div className="flex min-h-0 flex-col gap-2">
      <label className="focus-frame flex shrink-0 items-center gap-2 rounded-md border border-rule-control px-2.5 text-ink-2 focus-within:border-club-ink focus-within:ring-1 focus-within:ring-club-ink">
        <Search aria-hidden size={16} strokeWidth={1.75} />
        <span className="sr-only">Search emoji by name</span>
        <input
          ref={field}
          // It opens because they asked for it, and typing is the quickest way through 1,800 of them.
          autoFocus={autoFocus}
          value={query}
          onChange={({ target }) => setQuery(target.value)}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return;
            if (event.key === "Enter") {
              event.preventDefault();
              // What was typed last, not what is still on screen.
              const best = query.trim() && list?.searchEmoji(query)[0];
              if (best) onPick(best.emoji);
            } else if (event.key === "ArrowDown") {
              event.preventDefault();
              grid.current?.querySelector<HTMLElement>("button")?.focus();
            }
          }}
          placeholder="Search by name"
          autoComplete="off"
          enterKeyHint="done"
          className="min-h-11 min-w-0 flex-1 bg-transparent text-base text-ink outline-none placeholder:text-ink-3 tablet:min-h-9"
        />
      </label>
      <p role="status" className={list && first ? "sr-only" : "px-1 py-6 text-center text-sm text-ink-2"}>
        {failed
          ? "The emoji didn’t load. Close this and try again."
          : !list
            ? "Loading emoji…"
            : !first
              ? "No emoji by that name."
              : search && `${groups[0]!.emoji.length} found`}
      </p>
      {first && (
        <div
          ref={grid}
          onKeyDown={onGridKey}
          className="relative -mx-1 min-h-0 overflow-y-auto overscroll-contain px-1 pb-1"
        >
          {groups.map(({ name, emoji }) => (
            <section key={name} aria-label={name}>
              <h3 aria-hidden className="py-1.5 text-xs text-ink-2">
                {name}
              </h3>
              <div className="grid grid-cols-[repeat(auto-fill,minmax(2.5rem,1fr))]">
                {emoji.map((item) => (
                  <EmojiButton
                    key={item.emoji}
                    item={item}
                    isStop={item.emoji === stop}
                    onFocus={setActive}
                    onPick={onPick}
                  />
                ))}
              </div>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}

type ButtonProps = { item: Emoji; isStop: boolean; onFocus: (emoji: string) => void; onPick: (emoji: string) => void };

const EmojiButton = ({ item: { emoji, name }, isStop, onFocus, onPick }: ButtonProps) => (
  <button
    type="button"
    aria-label={name}
    title={name}
    tabIndex={isStop ? 0 : -1}
    onFocus={() => onFocus(emoji)}
    onClick={() => onPick(emoji)}
    className="focus-ring grid h-10 place-items-center rounded-sm font-emoji text-[1.375rem] leading-none -outline-offset-2 hover:bg-card"
  >
    {emoji}
  </button>
);

/** The nearest one in the row above or below, whichever group that is in. */
function beside(buttons: HTMLElement[], index: number, step: 1 | -1): HTMLElement | undefined {
  const { offsetTop: top, offsetLeft: left } = buttons[index]!;
  let row: number | undefined;
  let best: HTMLElement | undefined;
  for (let i = index + step; buttons[i]; i += step) {
    const button = buttons[i]!;
    if (button.offsetTop === top) continue;
    row ??= button.offsetTop;
    if (button.offsetTop !== row) break;
    if (!best || Math.abs(button.offsetLeft - left) < Math.abs(best.offsetLeft - left)) best = button;
  }
  return best;
}
