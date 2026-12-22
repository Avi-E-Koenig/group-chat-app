"use client";

import { ArrowDown, ArrowUp, CircleAlert, Lock, Pencil, Trash2 } from "lucide-react";
import { type KeyboardEvent, useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState } from "react";
import { type BodyPart, type Mentionable, parseBody } from "@/lib/domain/body";
import { countLabel, type Person } from "@/lib/domain/chat";
import type { SuggestFrom } from "@/lib/domain/draft";
import { clockTime, dayLabel, placeMessages } from "@/lib/domain/timeline";
import type { ChannelView, ViewMessage } from "@/lib/source/chat-source";
import { Avatar } from "./avatar";
import { Composer, LINK_BUTTON } from "./composer";
import { DeleteDialog } from "./delete-dialog";
import { FORMER_MEMBER } from "./people-list";

type Props = {
  messages: ViewMessage[];
  viewerId: string;
  people: ReadonlyMap<string, Person>;
  channels: readonly Mentionable[];
  online: string[];
  older: ChannelView["older"];
  onOlder: () => void;
  unread: number;
  newFrom: ChannelView["newFrom"];
  onLoadNew: () => void;
  onLook: (newestOnScreen: boolean) => void;
  onRetry: (key: string) => void;
  onDiscard: (key: string) => void;
  onEdit: (key: string, body: string) => Promise<boolean>;
  onDelete: (key: string) => Promise<boolean>;
  /** The owner and admins can delete anyone's message. */
  mayDeleteAny: boolean;
  /** Someone's name or avatar was pressed. */
  onPerson: (id: string) => void;
  /** Nothing can be sent or changed in here any more, only deleted. */
  isClosed?: boolean;
  suggestFrom: SuggestFrom;
};

const NEAR_BOTTOM_PX = 80;
/** Far enough from the top that older messages are usually there before you reach it. */
const NEAR_TOP_PX = 600;
/** How much of a message has to show before it counts as on screen. */
const PEEK_PX = 16;

export function MessageList({
  messages,
  viewerId,
  people,
  channels,
  online,
  older,
  onOlder,
  unread,
  newFrom,
  onLoadNew,
  onLook,
  onRetry,
  onDiscard,
  onEdit,
  onDelete,
  mayDeleteAny,
  onPerson,
  isClosed = false,
  suggestFrom,
}: Props) {
  const scroller = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLOListElement>(null);
  const following = useRef(true);
  /** Whether they have been put at their starting place. Not possible while the list is hidden, as on phones. */
  const landed = useRef(false);
  /** They asked for the "New" line, and it is still loading. */
  const wantsLine = useRef(false);
  const [atLatest, setAtLatest] = useState(true);
  const [active, setActive] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<string | null>(null);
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

  const toLine = () => {
    const line = list.current?.querySelector<HTMLElement>("[data-new-line]");
    if (!line) return false;
    following.current = false;
    // Not scrollIntoView: that also scrolls the page around the list, and takes the header off a phone's screen.
    const view = scroller.current!;
    view.scrollTop += line.getBoundingClientRect().top - view.getBoundingClientRect().top;
    return true;
  };

  function look() {
    const view = scroller.current!.getBoundingClientRect();
    // Your own unsent messages come after it, and say nothing about what has been read.
    const newest = find(messages.findLast(({ state }) => state === "sent")?.key)?.getBoundingClientRect();
    const seen = view.height > 0 && newest !== undefined && newest.top < view.bottom - PEEK_PX;
    onLook(seen && document.visibilityState === "visible");
  }

  /** Start at the first new message if there is one, or else at the newest. */
  function land() {
    landed.current = scroller.current!.clientHeight > 0;
    if (!landed.current) return;
    if (unread === 0 || !toLine()) toLatest();
  }

  /** The form or the dialog goes away, and with it the focus. */
  function finish(key: string) {
    setEditing(null);
    setDeleting(null);
    focusMessage(key);
  }

  // The form is taller than the message was, and its buttons are at the bottom.
  const onEditing = useEffectEvent(() => {
    const form = editing === null ? null : find(editing);
    if (!form) return;
    const view = scroller.current!;
    view.scrollTop += Math.max(0, form.getBoundingClientRect().bottom - view.getBoundingClientRect().bottom + 8);
  });
  useEffect(() => onEditing(), [editing]);

  // Older messages push everything down, so scroll by as much and what they're reading stays put.
  useLayoutEffect(() => {
    const before = top.current;
    const moved = before && before.key !== firstKey ? find(before.key) : null;
    if (moved && !following.current) scroller.current!.scrollTop += moved.offsetTop - before!.offset;
    top.current = firstKey ? { key: firstKey, offset: find(firstKey)?.offsetTop ?? 0 } : null;
  }, [firstKey]);

  // Stay at the bottom if that's where they were reading. Their own message always brings them back.
  useLayoutEffect(() => {
    if (landed.current && (following.current || lastIsMine)) toLatest();
  }, [last?.key, lastIsMine]);

  const onNewLine = useEffectEvent(() => {
    if (!wantsLine.current || !toLine()) return;
    wantsLine.current = false;
    focusMessage(newFrom?.key ?? undefined);
  });
  useLayoutEffect(() => onNewLine(), [newFrom?.key]);

  const onMessages = useEffectEvent(() => {
    if (!landed.current) land();
    look();
  });
  useLayoutEffect(() => onMessages(), [messages]);

  // The list also changes height by itself: the composer grows, the phone's keyboard opens, or on phones the
  // channel list takes its place and gives it back.
  const onResize = useEffectEvent(() => {
    if (scroller.current!.clientHeight === 0) landed.current = false;
    else if (!landed.current) land();
    else if (following.current) toLatest();
    look();
  });
  const onVisibility = useEffectEvent(() => look());
  useEffect(() => {
    const element = scroller.current;
    if (!element) return;
    const observer = new ResizeObserver(() => onResize());
    observer.observe(element);
    const onVisible = () => onVisibility();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      observer.disconnect();
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);

  function onScroll() {
    const { scrollHeight, scrollTop, clientHeight } = scroller.current!;
    following.current = scrollHeight - scrollTop - clientHeight < NEAR_BOTTOM_PX;
    setAtLatest(following.current);
    look();
    if (scrollTop < NEAR_TOP_PX && !following.current && older === "more") onOlder();
  }

  function onKeyDown(event: KeyboardEvent<HTMLOListElement>) {
    const rows = [...event.currentTarget.querySelectorAll<HTMLElement>("[data-message]")];
    const index = rows.indexOf(event.target as HTMLElement);
    if (index === -1) return;
    if (event.key === "Enter") {
      const authorId = messages.find(({ key }) => key === rows[index]!.dataset.message)?.authorId;
      // Or the same key press goes on to the dialog's first button.
      event.preventDefault();
      if (authorId && people.has(authorId)) onPerson(authorId);
      return;
    }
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
          {placed.map(({ message, startsDay, grouped: follows }) => {
            const isFirstNew = message.key === newFrom?.key;
            const grouped = follows && !isFirstNew;
            const isThere = message.state === "sent" && !message.deleted;
            const isMine = isThere && message.authorId === viewerId;
            const isEdited = isMine && !isClosed && editing === message.key;
            const author = people.get(message.authorId) ?? FORMER_MEMBER;
            const isOnline = online.includes(author.id);
            return (
              <li key={message.key}>
                {startsDay && (
                  <p className="flex items-center gap-3 px-3 py-4 font-display text-display-xs text-ink-3 uppercase before:h-px before:flex-1 before:bg-rule after:h-px after:flex-1 after:bg-rule">
                    {dayLabel(message.createdAt)}
                  </p>
                )}
                {isFirstNew && (
                  <p
                    data-new-line
                    className="flex items-center gap-2 px-3 pt-2 before:h-px before:flex-1 before:bg-rule-strong"
                  >
                    <span className="rounded-xs bg-accent px-1.5 py-1 font-display text-display-2xs text-on-accent uppercase">
                      New<span className="sr-only"> messages</span>
                    </span>
                  </p>
                )}
                <article
                  data-message={message.key}
                  tabIndex={message.key === stop ? 0 : -1}
                  onFocus={() => setActive(message.key)}
                  className={`group focus-ring relative flex scroll-my-4 gap-3 rounded-md px-3 py-1.5 -outline-offset-2 ${
                    message.state === "failed" ? "bg-danger-tint" : "hover:bg-card"
                  } ${grouped ? "" : "mt-2"}`}
                >
                  {grouped ? (
                    <span className="flex w-8 shrink-0 justify-center pt-1.5 font-display text-display-2xs text-ink-3 opacity-0 group-hover:opacity-100 group-focus:opacity-100 tablet:w-10">
                      <time dateTime={message.createdAt}>{clockTime(message.createdAt)}</time>
                    </span>
                  ) : (
                    // The same as the name next to it. By keyboard it's Enter on the message, which keeps the list one Tab stop.
                    <span onClick={() => author.id && onPerson(author.id)} className={author.id && "cursor-pointer"}>
                      <Avatar person={author} online={isOnline} />
                    </span>
                  )}
                  <div className="min-w-0 flex-1">
                    <h2 className={grouped ? "sr-only" : "flex items-baseline gap-2 text-base-strong"}>
                      {author.id && !grouped ? (
                        <button
                          type="button"
                          tabIndex={-1}
                          onClick={() => onPerson(author.id)}
                          className="focus-ring min-w-0 rounded-xs text-left break-words hover:underline"
                        >
                          {author.name}
                        </button>
                      ) : (
                        <span className="min-w-0 break-words">{author.name}</span>
                      )}
                      {isOnline && <span className="sr-only">, online</span>}
                      {!grouped && (
                        <time dateTime={message.createdAt} className="font-display text-display-xs text-ink-3">
                          {clockTime(message.createdAt)}
                        </time>
                      )}
                    </h2>
                    {isEdited ? (
                      <Composer
                        to=""
                        suggestFrom={suggestFrom}
                        onSend={() => {}}
                        editing={{
                          body: message.body,
                          onSave: (body) => onEdit(message.key, body),
                          onClose: () => finish(message.key),
                        }}
                      />
                    ) : message.deleted ? (
                      <p className="text-base text-ink-2 italic">Message deleted</p>
                    ) : (
                      <p
                        className={`text-base break-words whitespace-pre-wrap ${message.state === "sending" ? "text-ink-3" : ""}`}
                      >
                        <Body parts={parseBody(message.body, people, channels, message.hiddenChannels)} />
                        {message.edited && <span className="text-xs text-ink-2"> (edited)</span>}
                        {message.state === "sending" && <span className="text-xs"> Sending…</span>}
                      </p>
                    )}
                    {message.state === "failed" && (
                      <p className="flex flex-wrap items-center gap-x-3 text-sm-strong text-danger">
                        <span className="flex items-center gap-1.5">
                          <CircleAlert aria-hidden size={16} strokeWidth={1.75} />
                          Not sent.
                        </span>
                        {!isClosed && (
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
                        )}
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
                  {(isMine || (isThere && mayDeleteAny)) && !isEdited && (
                    // Shown on hover, and while the message has the focus: by keyboard, or after a tap. The bigger targets on
                    // a phone sit higher, so that they don't cover the message itself.
                    <div className="invisible absolute -top-9 right-3 flex rounded-md bg-ground p-0.5 text-ink-2 shadow-sm ring-1 ring-rule group-focus-within:visible group-hover:visible group-focus:visible tablet:-top-3">
                      {isMine && !isClosed && (
                        <button
                          type="button"
                          aria-label="Edit message"
                          tabIndex={message.key === stop ? 0 : -1}
                          onClick={() => setEditing(message.key)}
                          className={ACTION}
                        >
                          <Pencil aria-hidden size={16} strokeWidth={1.75} />
                        </button>
                      )}
                      <button
                        type="button"
                        aria-label="Delete message"
                        tabIndex={message.key === stop ? 0 : -1}
                        onClick={() => setDeleting(message.key)}
                        className={ACTION}
                      >
                        <Trash2 aria-hidden size={16} strokeWidth={1.75} />
                      </button>
                    </div>
                  )}
                </article>
              </li>
            );
          })}
        </ol>
      </div>
      {deleting !== null && <DeleteDialog onDelete={() => onDelete(deleting)} onClose={() => finish(deleting)} />}
      {newFrom?.key === null && (
        <button
          type="button"
          onClick={() => {
            wantsLine.current = true;
            onLoadNew();
          }}
          className={`${JUMP_BUTTON} top-3 bg-accent text-on-accent`}
        >
          <ArrowUp aria-hidden size={16} strokeWidth={1.75} />
          {newLabel(newFrom.count)}
        </button>
      )}
      {!atLatest && (
        <button
          type="button"
          onClick={() => {
            toLatest();
            focusMessage(last?.key);
          }}
          className={`${JUMP_BUTTON} bottom-3 ${unread > 0 ? "bg-accent text-on-accent" : "bg-club text-on-club hover:bg-club-active"}`}
        >
          <ArrowDown aria-hidden size={16} strokeWidth={1.75} />
          {unread > 0 ? newLabel(unread) : "Jump to latest"}
        </button>
      )}
    </div>
  );
}

const JUMP_BUTTON =
  "focus-ring absolute left-1/2 flex h-8.5 -translate-x-1/2 items-center gap-1.5 rounded-full px-4 text-sm-strong whitespace-nowrap shadow-md";
const newLabel = (count: number) => `${countLabel(count)} new ${count === 1 ? "message" : "messages"}`;
const ACTION = "focus-ring grid size-11 place-items-center rounded-sm hover:bg-card tablet:size-8";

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
