"use client";

import { ArrowDown, CircleAlert, Lock } from "lucide-react";
import { type KeyboardEvent, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { type BodyPart, parseBody } from "@/lib/domain/body";
import type { Club, Person } from "@/lib/domain/chat";
import { clockTime, dayLabel, placeMessages } from "@/lib/domain/timeline";
import type { ChannelView, ViewMessage } from "@/lib/source/chat-source";
import { Avatar } from "./avatar";

type Props = {
  messages: ViewMessage[];
  viewerId: string;
  people: ReadonlyMap<string, Person>;
  channels: Club["channels"];
  online: string[];
  older: ChannelView["older"];
  onOlder: () => void;
  onRetry: (key: string) => void;
  onDiscard: (key: string) => void;
};

const NEAR_BOTTOM_PX = 80;
/** Far enough from the top that older messages are usually there before you reach it. */
const NEAR_TOP_PX = 600;

export function MessageList({
  messages,
  viewerId,
  people,
  channels,
  online,
  older,
  onOlder,
  onRetry,
  onDiscard,
}: Props) {
  const scroller = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLOListElement>(null);
  const following = useRef(true);
  const [atLatest, setAtLatest] = useState(true);
  const [active, setActive] = useState<string | null>(null);
  const placed = useMemo(() => placeMessages(messages), [messages]);
  const firstKey = messages[0]?.key;
  const last = messages.at(-1);
  const top = useRef<{ key: string; offset: number } | null>(null);
  const lastIsMine = last?.authorId === viewerId;
  // One Tab stop for the whole list; the arrow keys move between messages.
  const stop = messages.some(({ key }) => key === active) ? active : last?.key;

  function toLatest() {
    scroller.current?.scrollTo({ top: scroller.current.scrollHeight });
  }

  // These buttons disappear when used, and focus would fall back to the top of the page.
  const find = (key?: string) => list.current?.querySelector<HTMLElement>(`[data-message="${key}"]`);
  const focusMessage = (key?: string) => find(key)?.focus();

  // Older messages push everything down, so scroll by as much and what they're reading stays put.
  useLayoutEffect(() => {
    const before = top.current;
    const moved = before && before.key !== firstKey ? find(before.key) : null;
    if (moved && !following.current) scroller.current!.scrollTop += moved.offsetTop - before!.offset;
    top.current = firstKey ? { key: firstKey, offset: find(firstKey)?.offsetTop ?? 0 } : null;
  }, [firstKey]);

  // Stay at the bottom if that's where they were reading. Their own message always brings them back.
  useLayoutEffect(() => {
    if (following.current || lastIsMine) toLatest();
  }, [last?.key, lastIsMine]);

  // The list also changes height by itself: the composer grows, or the phone's keyboard opens.
  useEffect(() => {
    const element = scroller.current;
    if (!element) return;
    const observer = new ResizeObserver(() => following.current && toLatest());
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  function onScroll() {
    const { scrollHeight, scrollTop, clientHeight } = scroller.current!;
    following.current = scrollHeight - scrollTop - clientHeight < NEAR_BOTTOM_PX;
    setAtLatest(following.current);
    if (scrollTop < NEAR_TOP_PX && !following.current && older === "more") onOlder();
  }

  function onKeyDown(event: KeyboardEvent<HTMLOListElement>) {
    const rows = [...event.currentTarget.querySelectorAll<HTMLElement>("[data-message]")];
    const index = rows.indexOf(event.target as HTMLElement);
    if (index === -1) return;
    const next = { ArrowUp: index - 1, ArrowDown: index + 1, Home: 0, End: rows.length - 1 }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    if (next === -1 && older !== "none") onOlder();
    rows[next]?.focus();
  }

  return (
    <div className="relative min-h-0 flex-1">
      <div
        ref={scroller}
        onScroll={onScroll}
        className="h-full overflow-y-auto overscroll-contain py-4 [overflow-anchor:none]"
      >
        {older !== "none" && (
          <div className="flex h-11 items-center justify-center">
            <button
              type="button"
              aria-disabled={older === "loading"}
              onClick={() => {
                // The button moves out of view, or goes away. Going up from here leads into the older messages.
                following.current = false;
                focusMessage(firstKey);
                onOlder();
              }}
              className="focus-ring min-h-11 rounded-md px-3 text-sm-strong text-club-ink underline underline-offset-4"
            >
              {
                {
                  more: "Load older messages",
                  loading: "Loading older messages…",
                  failed: "Older messages didn’t load. Try again",
                }[older]
              }
            </button>
          </div>
        )}
        <ol
          ref={list}
          onKeyDown={onKeyDown}
          aria-label="Messages"
          className="flex min-h-full max-w-log flex-col justify-end px-1 tablet:px-3 desktop:px-5"
        >
          {placed.map(({ message, startsDay, grouped }) => {
            const author = people.get(message.authorId) ?? FORMER_MEMBER;
            const isOnline = online.includes(author.id);
            return (
              <li key={message.key}>
                {startsDay && (
                  <p className="flex items-center gap-3 px-3 py-4 font-display text-display-xs text-ink-3 uppercase before:h-px before:flex-1 before:bg-rule after:h-px after:flex-1 after:bg-rule">
                    {dayLabel(message.createdAt)}
                  </p>
                )}
                <article
                  data-message={message.key}
                  tabIndex={message.key === stop ? 0 : -1}
                  onFocus={() => setActive(message.key)}
                  className={`group focus-ring flex scroll-my-4 gap-3 rounded-md px-3 py-1.5 -outline-offset-2 ${
                    message.state === "failed" ? "bg-danger-tint" : "hover:bg-card"
                  } ${grouped ? "" : "mt-2"}`}
                >
                  {grouped ? (
                    <span className="flex w-8 shrink-0 justify-center pt-1.5 font-display text-display-2xs text-ink-3 opacity-0 group-hover:opacity-100 group-focus:opacity-100 tablet:w-10">
                      <time dateTime={message.createdAt}>{clockTime(message.createdAt)}</time>
                    </span>
                  ) : (
                    <Avatar person={author} online={isOnline} />
                  )}
                  <div className="min-w-0 flex-1">
                    <h2 className={grouped ? "sr-only" : "flex items-baseline gap-2 text-base-strong"}>
                      <span className="min-w-0 break-words">{author.name}</span>
                      {isOnline && <span className="sr-only">, online</span>}
                      {!grouped && (
                        <time dateTime={message.createdAt} className="font-display text-display-xs text-ink-3">
                          {clockTime(message.createdAt)}
                        </time>
                      )}
                    </h2>
                    <p
                      className={`text-base break-words whitespace-pre-wrap ${message.state === "sending" ? "text-ink-3" : ""}`}
                    >
                      <Body parts={parseBody(message.body, people, channels)} />
                      {message.state === "sending" && <span className="text-xs"> Sending…</span>}
                    </p>
                    {message.state === "failed" && (
                      <p className="flex flex-wrap items-center gap-x-3 text-sm-strong text-danger">
                        <span className="flex items-center gap-1.5">
                          <CircleAlert aria-hidden size={16} strokeWidth={1.75} />
                          Not sent.
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            focusMessage(message.key);
                            onRetry(message.key);
                          }}
                          className={LINK_BUTTON}
                        >
                          Try again
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            focusMessage(messages[messages.indexOf(message) - 1]?.key);
                            onDiscard(message.key);
                          }}
                          className={LINK_BUTTON}
                        >
                          Delete
                        </button>
                      </p>
                    )}
                  </div>
                </article>
              </li>
            );
          })}
        </ol>
      </div>
      {!atLatest && (
        <button
          type="button"
          onClick={() => {
            toLatest();
            focusMessage(last?.key);
          }}
          className="focus-ring absolute bottom-3 left-1/2 flex h-8.5 -translate-x-1/2 items-center gap-1.5 rounded-full bg-club px-4 text-sm-strong text-on-club shadow-md hover:bg-club-active"
        >
          <ArrowDown aria-hidden size={16} strokeWidth={1.75} />
          Jump to latest
        </button>
      )}
    </div>
  );
}

const LINK_BUTTON = "focus-ring min-h-11 rounded-xs underline underline-offset-4 tablet:min-h-8";
const FORMER_MEMBER: Person = { id: "", name: "Former member", avatarSeed: "former-member" };

function Body({ parts }: { parts: BodyPart[] }) {
  return parts.map((part, index) => {
    if (part.type === "text") return part.text;
    if (part.type === "person") {
      return (
        <span key={index} className="rounded-xs bg-mention px-0.5 font-semibold">
          @{part.name}
        </span>
      );
    }
    return (
      <span key={index} className="font-semibold text-club-ink">
        {part.isPrivate ? (
          <Lock role="img" aria-label="Private:" size={14} className="mr-0.5 inline align-baseline" />
        ) : (
          "#"
        )}
        {part.name}
      </span>
    );
  });
}
