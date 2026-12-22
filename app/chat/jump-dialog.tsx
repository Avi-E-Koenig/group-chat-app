"use client";

import { Lock } from "lucide-react";
import { type KeyboardEvent, useEffect, useId, useMemo, useRef, useState } from "react";
import { Dialog } from "@/app/ui/dialog";
import { REFUSALS } from "@/lib/domain/club";
import { findTargets, jumpTargets, suggestTargets, type Target } from "@/lib/domain/jump";
import type { ChatSource } from "@/lib/source/chat-source";
import type { Counts } from "@/lib/source/unread";
import { Avatar } from "./avatar";
import { countText, directTally } from "./count-badge";
import { Crest } from "./crest";
import { useHome } from "./use-home";

type Props = {
  source: ChatSource;
  unread: ReadonlyMap<string, Counts>;
  clubId: string | undefined;
  currentId: string | undefined;
  /** The conversations they had open, the latest first. */
  recent: string[];
  onGo: (path: string) => void;
  onClose: () => void;
};

/** Finds any club, channel or person by name. It looks only through what the page already has. */
export function JumpDialog({ source, unread, clubId, currentId, recent, onGo, onClose }: Props) {
  const { clubs, people } = useHome(source);
  const [search, setSearch] = useState("");
  const [active, setActive] = useState(0);
  const [joining, setJoining] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const list = useRef<HTMLUListElement>(null);
  const id = useId();

  const targets = useMemo(
    () => jumpTargets(clubs, people, source.viewerId, clubId),
    [clubs, people, source.viewerId, clubId],
  );
  const isSearching = search.trim() !== "";
  const shown = isSearching ? findTargets(targets, search) : suggestTargets(targets, unread, recent, currentId);
  const chosen = Math.min(active, shown.length - 1);
  useEffect(() => {
    list.current?.children[chosen]?.scrollIntoView({ block: "nearest" });
  }, [chosen]);

  async function go(target: Target, close: () => void) {
    if (joining) return;
    if (target.kind === "join") {
      setJoining(true);
      setError(null);
      const entry = await source.clubs.addToChannel(target.id!, source.viewerId);
      setJoining(false);
      if (!list.current) return;
      if (!entry || !("channelId" in entry)) {
        return setError(entry ? REFUSALS[entry.refusal] : "That didn’t work. Try again.");
      }
    }
    close();
    onGo(target.path);
  }

  function onKeyDown(event: KeyboardEvent, close: () => void) {
    if (event.nativeEvent.isComposing || shown.length === 0) return;
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (step) {
      event.preventDefault();
      setActive((chosen + step + shown.length) % shown.length);
    }
    if (event.key === "Enter") {
      event.preventDefault();
      void go(shown[chosen]!, close);
    }
  }

  return (
    <Dialog title="Jump to" onClose={onClose}>
      {(close) => (
        <div className="flex flex-col gap-3 pt-3">
          <input
            role="combobox"
            aria-label="Club, channel or person"
            aria-expanded={shown.length > 0}
            aria-controls={`${id}-list`}
            aria-autocomplete="list"
            aria-activedescendant={shown.length > 0 ? `${id}-${chosen}` : undefined}
            placeholder="Club, channel or person"
            autoComplete="off"
            enterKeyHint="go"
            value={search}
            onChange={(event) => {
              setSearch(event.target.value);
              setActive(0);
              setError(null);
            }}
            onKeyDown={(event) => onKeyDown(event, close)}
            className="focus-ring min-h-11 rounded-md border border-rule-control bg-ground px-3 text-base text-ink placeholder:text-ink-3 focus:border-club-ink"
          />
          <ul
            ref={list}
            id={`${id}-list`}
            role="listbox"
            aria-label={isSearching ? "Found" : "Unread and recent"}
            className="-mx-2 max-h-[min(24rem,50dvh)] overflow-y-auto"
          >
            {shown.map((target, index) => (
              <li
                key={target.path}
                id={`${id}-${index}`}
                role="option"
                aria-selected={index === chosen}
                // Keeps the focus, and a phone's keyboard, where it is.
                onPointerDown={(event) => event.preventDefault()}
                onClick={() => go(target, close)}
                className={`flex min-h-11 cursor-pointer items-center gap-2.5 rounded-md px-2.5 text-base ${
                  index === chosen ? "bg-card" : "hover:bg-card"
                }`}
              >
                <TargetIcon target={target} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-base-strong">{target.name}</span>
                  {target.kind !== "club" && (
                    <span className="block truncate text-xs text-ink-2">
                      <span className="sr-only">, </span>
                      {target.club.name}
                    </span>
                  )}
                </span>
                <Aside target={target} unread={unread} joining={joining && index === chosen} />
              </li>
            ))}
          </ul>
          {shown.length === 0 && (
            <p className="text-base text-ink-2">
              {isSearching ? "Nothing by that name in your clubs." : "Nothing unread. Type to find a place."}
            </p>
          )}
          <p role="status" className="sr-only">
            {isSearching ? `${shown.length} found` : ""}
          </p>
          {error && (
            <p role="alert" className="text-sm text-danger">
              {error}
            </p>
          )}
        </div>
      )}
    </Dialog>
  );
}

function TargetIcon({ target: { kind, club, person, isPrivate } }: { target: Target }) {
  if (kind === "club") {
    return (
      <span
        data-club={club.colorPair}
        className="grid size-7 shrink-0 place-items-center rounded-sm bg-club text-accent"
      >
        <Crest name={club.crest} size={16} />
      </span>
    );
  }
  if (person) return <Avatar person={person} className="size-7" />;
  return (
    <span className="grid size-7 shrink-0 place-items-center text-club-ink">
      {isPrivate ? <Lock role="img" aria-label="Private:" size={16} strokeWidth={1.75} /> : <span aria-hidden>#</span>}
    </span>
  );
}

function Aside({ target, unread, joining }: { target: Target; unread: Props["unread"]; joining: boolean }) {
  const counts = target.id === undefined ? undefined : unread.get(target.id);
  const text =
    target.kind === "join"
      ? joining
        ? "Joining…"
        : "Join"
      : counts && countText(target.kind === "direct" ? directTally(counts) : counts);
  return text ? (
    <span className="shrink-0 text-xs-strong text-ink-2">
      <span className="sr-only">, </span>
      {text}
    </span>
  ) : null;
}
