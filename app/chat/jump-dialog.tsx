"use client";

import { Lock } from "lucide-react";
import { type KeyboardEvent, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { Dialog } from "@/app/ui/dialog";
import type { Badge } from "@/lib/domain/badge";
import { REFUSALS } from "@/lib/domain/club";
import { findTargets, jumpTargets, suggestTargets, type Target } from "@/lib/domain/jump";
import { MAX_SEARCH } from "@/lib/domain/search";
import type { ChatSource } from "@/lib/source/chat-source";
import { Avatar } from "./avatar";
import { countText } from "./count-badge";
import { Crest } from "./crest";
import { FoundMessages, SearchNote } from "./found-messages";
import { pathOf } from "./place";
import { useHome } from "./use-home";

type Props = {
  source: ChatSource;
  badges: ReadonlyMap<string, Badge>;
  clubId: string | undefined;
  currentId: string | undefined;
  /** The conversations they had open, the latest first. */
  recent: string[];
  onGo: (path: string) => void;
  onClose: () => void;
};

/**
 * Finds any club, channel or person by name, among what the page already has. Below them come the messages of the club
 * they are in, which the server looks through.
 */
export function JumpDialog({ source, badges, clubId, currentId, recent, onGo, onClose }: Props) {
  const { clubs, people } = useHome(source);
  const [search, setSearch] = useState("");
  const [active, setActive] = useState(0);
  const [joining, setJoining] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const id = useId();

  const targets = useMemo(
    () => jumpTargets(clubs, people, source.viewerId, clubId),
    [clubs, people, source.viewerId, clubId],
  );
  const isSearching = search.trim() !== "";
  const shown = isSearching ? findTargets(targets, search) : suggestTargets(targets, badges, recent, currentId);
  const { search: messages } = source;
  const found = useSyncExternalStore(messages.subscribe, messages.getView, messages.getView);
  const club = clubs.find(({ id }) => id === clubId);
  const hits = club ? found.hits : [];
  /** The places, then the messages, then what loads more of them. */
  const count = shown.length + hits.length + (hits.length > 0 && found.hasMore ? 1 : 0);
  const chosen = Math.min(active, count - 1);
  useEffect(() => {
    // The first one brings its heading along.
    if (chosen === 0) list.current?.scrollTo({ top: 0 });
    else list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" });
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

  function choose(index: number, close: () => void) {
    const target = shown[index];
    if (target) return void go(target, close);
    const hit = hits[index - shown.length];
    if (!hit) return messages.loadMore();
    // These may still be the results of what they typed before.
    if (found.status !== "ready") return;
    close();
    onGo(pathOf(club!.id, hit));
  }

  function onKeyDown(event: KeyboardEvent, close: () => void) {
    if (event.nativeEvent.isComposing || count === 0) return;
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (step) {
      event.preventDefault();
      setActive((chosen + step + count) % count);
    }
    if (event.key === "Enter") {
      event.preventDefault();
      choose(chosen, close);
    }
  }

  return (
    <Dialog title="Jump to" onClose={onClose}>
      {(close) => (
        <div className="flex flex-col gap-3 pt-3">
          <input
            role="combobox"
            aria-label={club ? "Club, channel, person or words in a message" : "Club, channel or person"}
            aria-expanded={count > 0}
            aria-controls={`${id}-list`}
            aria-autocomplete="list"
            aria-activedescendant={count > 0 ? `${id}-${chosen}` : undefined}
            placeholder={club ? "Name, or words in a message" : "Club, channel or person"}
            maxLength={MAX_SEARCH}
            autoComplete="off"
            enterKeyHint="go"
            value={search}
            onChange={(event) => {
              setSearch(event.target.value);
              if (club) messages.look(club.id, event.target.value);
              setActive(0);
              setError(null);
            }}
            onKeyDown={(event) => onKeyDown(event, close)}
            className="focus-ring min-h-11 rounded-md border border-rule-control bg-ground px-3 text-base text-ink placeholder:text-ink-3 focus:border-club-ink"
          />
          <div
            ref={list}
            id={`${id}-list`}
            role="listbox"
            aria-label={isSearching ? "Found" : "Unread and recent"}
            className="-mx-2 max-h-[min(28rem,55dvh)] overflow-y-auto"
          >
            {shown.length > 0 && (
              <ul role="group" aria-label={isSearching ? "Clubs, channels and people" : "Unread and recent"}>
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
                    <Aside target={target} badges={badges} joining={joining && index === chosen} />
                  </li>
                ))}
              </ul>
            )}
            {club && isSearching && hits.length > 0 && (
              <FoundMessages
                {...{ club, people, hits, id, chosen }}
                viewerId={source.viewerId}
                words={found.words}
                more={found.hasMore ? found.more : null}
                first={shown.length}
                onChoose={(index) => choose(index, close)}
              />
            )}
          </div>
          {shown.length === 0 && hits.length === 0 && (!club || found.status !== "loading") && (
            <p className="text-base text-ink-2">
              {isSearching ? "Nothing by that name in your clubs." : "Nothing unread. Type to find a place."}
            </p>
          )}
          {club && isSearching && <SearchNote club={club} view={found} onRetry={messages.retry} />}
          <p role="status" className="sr-only">
            {!isSearching || (club && found.status === "loading")
              ? ""
              : `${shown.length} ${shown.length === 1 ? "place" : "places"}${club ? ` and ${hits.length}${found.hasMore ? " or more" : ""} ${hits.length === 1 ? "message" : "messages"}` : ""} found`}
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

function Aside({ target, badges, joining }: { target: Target; badges: Props["badges"]; joining: boolean }) {
  const badge = target.id === undefined ? undefined : badges.get(target.id);
  const text = target.kind === "join" ? (joining ? "Joining…" : "Join") : badge && countText(badge);
  return text ? (
    <span className="shrink-0 text-xs-strong text-ink-2">
      <span className="sr-only">, </span>
      {text}
    </span>
  ) : null;
}
