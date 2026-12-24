"use client";

import { ArrowDown, ArrowUp } from "lucide-react";
import { type KeyboardEvent, use, useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState } from "react";
import { bodyText, type Mentionable, messageText, parseBody } from "@/lib/domain/body";
import { countLabel, type Person } from "@/lib/domain/chat";
import type { SuggestFrom } from "@/lib/domain/draft";
import { canReact } from "@/lib/domain/reactions";
import { clockTime, dayLabel, placeMessages } from "@/lib/domain/timeline";
import type { ChannelView, ViewMessage } from "@/lib/source/chat-source";
import type { ThreadCounts } from "@/lib/source/unread";
import { Composer } from "./composer";
import { DeleteDialog } from "./delete-dialog";
import { ActionBar, ActionSheet, type MessageActions } from "./message-actions";
import { altsOf, isSameData, MessageRow, type RowHandlers } from "./message-row";
import { FORMER_MEMBER } from "./people-list";
import { PhotoViewer } from "./photo-viewer";
import { presenceWord, usePresent } from "./use-presence";
import { WhoReacted } from "./reactions";
import { isQuick, nameOfEmoji, useEmoji } from "./use-emoji";
import { useHold } from "./use-hold";
import { useViewerZone } from "./use-now";
import { PhotoPlace } from "./use-photos";

export type MessageListProps = {
  messages: ViewMessage[];
  viewerId: string;
  people: ReadonlyMap<string, Person>;
  channels: readonly Mentionable[];
  older: ChannelView["older"];
  onOlder: () => void;
  unread: number;
  /** The viewer's quiet hours: `unread` still decides where they land, but no count shows. */
  isQuiet: boolean;
  newFrom: ChannelView["newFrom"];
  onLoadNew: () => void;
  onLook: (newestOnScreen: boolean) => void;
  onRetry: (key: string) => void;
  onDiscard: (key: string) => void;
  onEdit: (key: string, body: string) => Promise<boolean>;
  onDelete: (key: string) => Promise<boolean>;
  onReact: (key: string, emoji: string, on: boolean) => Promise<boolean>;
  /** For the image of a link's card. Left out where nothing has been stored yet. */
  loadCardImage?: (cardId: string) => Promise<string | null>;
  /** The owner and admins can delete anyone's message. */
  mayDeleteAny: boolean;
  /** Someone's name or avatar was pressed. */
  onPerson: (id: string) => void;
  /** Nothing can be sent or changed in here any more, only deleted. */
  isClosed?: boolean;
  suggestFrom: SuggestFrom;
  /** Left out where messages have no threads, or this is one. */
  threads?: { unread: ReadonlyMap<string, ThreadCounts>; onOpen: (messageId: string) => void };
  /** Something lies over all of it, so nothing here has been seen. */
  isCovered?: boolean;
  /** Makes this a thread: the first message is what the others answer, and this stands between them. */
  repliesLabel?: string;
  /** The focus goes into the list when it opens. */
  takesFocus?: boolean;
  /** Set for part of a conversation, around the message with this key. Its end may not be the newest message. */
  part?: { target: string | null; newer: ChannelView["older"]; onNewer: () => void; onLatest: () => void };
};

const NEAR_BOTTOM_PX = 80;
/** Far enough from the top that older messages are usually there before you reach it. */
const NEAR_TOP_PX = 600;
/** How much of a message has to show before it counts as on screen. */
const PEEK_PX = 16;

export function MessageList({
  messages,
  viewerId,
  people: givenPeople,
  channels: givenChannels,
  older,
  onOlder,
  unread,
  isQuiet,
  newFrom,
  onLoadNew,
  onLook,
  onRetry,
  onDiscard,
  onEdit,
  onDelete,
  onReact,
  loadCardImage,
  mayDeleteAny,
  onPerson,
  isClosed = false,
  suggestFrom,
  threads,
  isCovered = false,
  repliesLabel,
  takesFocus = false,
  part,
}: MessageListProps) {
  // Both are made anew with every change in the club, such as someone who is coming to a meet-up.
  const people = useSame(givenPeople, (before, after) => isSameData([...before], [...after]));
  const channels = useSame(givenChannels, (before, after) => isSameData(before.map(namesOf), after.map(namesOf)));
  const present = usePresent();
  const scroller = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLOListElement>(null);
  const following = useRef(true);
  /** Whether they have been put at their starting place. Not possible while the list is hidden, as on phones. */
  const landed = useRef(false);
  /** They asked for the "New" line, and it is still loading. */
  const wantsLine = useRef(false);
  const [atLatest, setAtLatest] = useState(true);
  const [active, setActive] = useState<string | null>(part?.target ?? null);
  const [editing, setEditing] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<string | null>(null);
  const [hovered, setHovered] = useState<string | null>(null);
  /** Whether the focus is in the list. From outside it is one Tab stop, and what a message holds comes after that. */
  const [isFocused, setIsFocused] = useState(false);
  /** The message whose menu or picker is open. */
  const [open, setOpen] = useState<string | null>(null);
  const [asked, setAsked] = useState<{ what: "sheet" | "who"; key: string } | null>(null);
  /** The photo that is open at full size. */
  const [viewing, setViewing] = useState<{ key: string; index: number } | null>(null);
  const place = use(PhotoPlace)?.name;
  const [notice, setNotice] = useState<{ key: string; text: string } | null>(null);
  const [copied, setCopied] = useState("");
  const emoji = useEmoji(messages.some(needsNames)).list;
  const nameOf = (character: string) => nameOfEmoji(character, emoji);
  const today = todayIs();
  // Times and days are others in another time zone.
  const zone = useViewerZone();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const placed = useMemo(() => placeMessages(messages), [messages, zone]);
  const firstKey = messages[0]?.key;
  const last = messages.at(-1);
  const top = useRef<{ key: string; offset: number } | null>(null);
  /** The first message on screen and where it is, so a change further up doesn't move what they're reading. */
  const anchor = useRef<{ key: string; offset: number } | null>(null);
  const lastIsMine = last?.authorId === viewerId;
  const isPart = part !== undefined;
  const newer = part?.newer ?? "none";
  // One Tab stop for the whole list; the arrow keys move between messages.
  const stop = messages.some(({ key }) => key === active) ? active : last?.key;

  function toLatest() {
    anchor.current = null;
    scroller.current?.scrollTo({ top: scroller.current.scrollHeight });
  }

  // These buttons disappear when used, and focus would fall back to the top of the page.
  const find = (key?: string) => list.current?.querySelector<HTMLElement>(`[data-message="${key}"]`);
  const focusMessage = (key?: string) => find(key)?.focus();

  const toLine = () => {
    const line = list.current?.querySelector<HTMLElement>("[data-new-line]");
    if (!line) return false;
    following.current = false;
    anchor.current = null;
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
    onLook(seen && !isCovered && document.visibilityState === "visible");
  }

  function dropAnchor() {
    const view = scroller.current!.getBoundingClientRect();
    const rows = [...list.current!.querySelectorAll<HTMLElement>("[data-message]")];
    // They are in order, so half of the rest can be left out each time.
    let [low, high] = [0, rows.length];
    while (low < high) {
      const middle = (low + high) >> 1;
      if (rows[middle]!.getBoundingClientRect().bottom > view.top) high = middle;
      else low = middle + 1;
    }
    const row = rows[low];
    anchor.current = row ? { key: row.dataset.message!, offset: row.getBoundingClientRect().top - view.top } : null;
  }

  function holdAnchor() {
    const at = anchor.current;
    const row = at && !following.current ? find(at.key) : null;
    if (!row) return;
    const view = scroller.current!;
    view.scrollTop += row.getBoundingClientRect().top - view.getBoundingClientRect().top - at!.offset;
  }

  /** Start at the first new message if there is one, or else at the newest. */
  function land() {
    landed.current = scroller.current!.clientHeight > 0;
    if (!landed.current) return;
    if (part) return toTarget(part.target);
    // What they have just sent is at the end.
    const isAtLine = unread > 0 && last?.state !== "sending" && toLine();
    if (!isAtLine) toLatest();
    if (takesFocus) focusMessage((isAtLine && newFrom?.key) || last?.key);
  }

  /** In the middle, or from its top when it is longer than the screen. */
  function toTarget(key: string | null) {
    following.current = false;
    const row = key === null ? null : find(key);
    if (!row) return;
    const view = scroller.current!;
    const [at, frame] = [row.getBoundingClientRect(), view.getBoundingClientRect()];
    view.scrollTop += at.top - frame.top - Math.max(16, (frame.height - at.height) / 2);
    row.focus({ preventScroll: true });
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
    if (landed.current && (following.current || (lastIsMine && !isPart))) toLatest();
  }, [last?.key, lastIsMine, isPart]);

  const onNewLine = useEffectEvent(() => {
    if (!wantsLine.current || !toLine()) return;
    wantsLine.current = false;
    focusMessage(newFrom?.key ?? undefined);
  });
  useLayoutEffect(() => onNewLine(), [newFrom?.key]);

  const onMessages = useEffectEvent(() => {
    if (!landed.current) land();
    else if (following.current) toLatest();
    else holdAnchor();
    dropAnchor();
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
  useEffect(() => onVisibility(), [isCovered]);
  // Not useEffect, which stops only after the page has been drawn without the list. The observer sees it go before that.
  useLayoutEffect(() => {
    const element = scroller.current;
    if (!element) return;
    const observer = new ResizeObserver(() => onResize());
    observer.observe(element);
    // A notice below the last message makes the list taller too.
    observer.observe(list.current!);
    const onVisible = () => onVisibility();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      observer.disconnect();
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);

  function onScroll() {
    const { scrollHeight, scrollTop, clientHeight } = scroller.current!;
    const below = scrollHeight - scrollTop - clientHeight;
    // With more to come, the end of the list isn't a place to stay at.
    following.current = newer === "none" && below < NEAR_BOTTOM_PX;
    setAtLatest(following.current);
    dropAnchor();
    look();
    if (scrollTop < NEAR_TOP_PX && !following.current && older === "more") onOlder();
    if (below < NEAR_TOP_PX && newer === "more") part!.onNewer();
  }

  async function react(key: string, character: string, on: boolean) {
    const { reactions = [] } = messages.find((message) => message.key === key) ?? {};
    // The pill goes away with the last one, and the focus with it.
    if (!on && reactions.find((item) => item.emoji === character)?.by.length === 1) focusMessage(key);
    setNotice(null);
    if (on && !canReact(reactions, character)) {
      return setNotice({ key, text: "There’s no room for another emoji. You can join in with one of these." });
    }
    if (!(await onReact(key, character, on))) {
      setNotice({ key, text: "Your reaction didn’t get through. Try again." });
    }
  }

  const textOf = ({ body, hiddenChannels }: ViewMessage) => bodyText(parseBody(body, people, channels, hiddenChannels));

  function actionsFor(message: ViewMessage): MessageActions {
    const { key, reactions = [] } = message;
    const isMine = message.authorId === viewerId;
    return {
      reactions,
      viewerId,
      onReply: threads && message.id ? () => threads.onOpen(message.id!) : undefined,
      onReact: isClosed ? undefined : (character, on) => void react(key, character, on),
      onCopy: message.body
        ? () => {
            setCopied("");
            navigator.clipboard.writeText(textOf(message)).then(
              () => setCopied("Copied"),
              () => setNotice({ key, text: "Your browser didn’t allow copying." }),
            );
          }
        : undefined,
      onWhoReacted: reactions.length > 0 ? () => setAsked({ what: "who", key }) : undefined,
      onEdit: isMine && !isClosed ? () => setEditing(key) : undefined,
      onDelete: isMine || mayDeleteAny ? () => setDeleting(key) : undefined,
    };
  }

  const hold = useHold("[data-message]", ({ dataset }) => {
    const key = dataset.message!;
    if (key !== editing && isThere(messages.find((message) => message.key === key))) setAsked({ what: "sheet", key });
  });
  const askedAbout = asked && messages.find((message) => message.key === asked.key && isThere(message));

  const viewed = viewing && messages.find(({ key }) => key === viewing.key);
  function closeViewer({ key, index }: NonNullable<typeof viewing>) {
    setViewing(null);
    // One that failed meanwhile is no button any more.
    const button = find(key)?.querySelector<HTMLElement>(`[data-photo="${index}"]`);
    if (button) button.focus();
    else focusMessage(key);
  }

  function closeAsked() {
    setAsked(null);
    focusMessage(asked?.key);
  }

  const on = useSteady<RowHandlers>({
    focus: setActive,
    enter: setHovered,
    leave: (key) => setHovered((hovered) => (hovered === key ? null : hovered)),
    person: onPerson,
    actions: (key) => setAsked({ what: "sheet", key }),
    photo: (key, index) => setViewing({ key, index }),
    react: (key, character, on) => void react(key, character, on),
    thread: (messageId) => threads?.onOpen(messageId),
    loadCardImage: async (cardId) => (await loadCardImage?.(cardId)) ?? null,
    retry(key) {
      focusMessage(key);
      onRetry(key);
    },
    discard(key) {
      focusMessage(messages[messages.findIndex((message) => message.key === key) - 1]?.key);
      onDiscard(key);
    },
  });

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
    if (event.key === "Escape" && repliesLabel === undefined) {
      // In a thread it closes that. Not every conversation has a field: nobody can write to someone who has left.
      const field = event.currentTarget.closest("section")?.querySelector<HTMLElement>(":scope > form textarea");
      if (!field) return;
      event.preventDefault();
      field.focus();
      return;
    }
    const next = { ArrowUp: index - 1, ArrowDown: index + 1, Home: 0, End: rows.length - 1 }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    if (next === -1 && older !== "none") onOlder();
    if (next === rows.length && newer !== "none") part!.onNewer();
    rows[next]?.focus();
  }

  return (
    <div className="relative min-h-0 flex-1">
      <div
        ref={scroller}
        data-scroller
        onScroll={onScroll}
        className="relative h-full overflow-y-auto overscroll-contain py-4 [overflow-anchor:none]"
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
          onFocus={() => setIsFocused(true)}
          onBlur={({ currentTarget, relatedTarget }) => {
            // Leaving the window blurs too, but the focus is still here when they return.
            if (currentTarget.contains(relatedTarget) || currentTarget.contains(document.activeElement)) return;
            setIsFocused(false);
          }}
          {...hold}
          aria-label={repliesLabel === undefined ? "Messages" : "Thread"}
          className={`flex min-h-full max-w-log flex-col px-1 tablet:px-3 ${repliesLabel === undefined ? "justify-end desktop:px-5" : ""}`}
        >
          {placed.map(({ message, startsDay, grouped }, index) => {
            const { key, authorId } = message;
            const isFirstNew = key === newFrom?.key;
            const isFirstReply = repliesLabel !== undefined && older === "none" && index === 1;
            const canAct = isThere(message);
            const isEdited = canAct && !isClosed && editing === key;
            const isStop = key === stop;
            // Only where it can be seen: a hundred of these would be slow.
            const hasBar = canAct && !isEdited && ((isStop && isFocused) || key === hovered || key === open);
            const isMember = people.has(authorId);
            return (
              // Whatever is new on every render belongs in `bar` or `form`, which few rows have. Any other prop like that
              // would draw all of them again.
              <MessageRow
                key={key}
                {...{ message, startsDay, isFirstNew, canAct, isStop, viewerId, people, channels, place, today, zone }}
                grouped={grouped && !isFirstNew && !isFirstReply}
                emoji={needsNames(message) ? emoji : null}
                repliesLabel={isFirstReply ? repliesLabel : undefined}
                isTarget={key === part?.target}
                isActive={isStop && isFocused}
                isClosed={isClosed}
                state={isMember ? present.get(authorId) : undefined}
                word={isMember ? presenceWord(present, authorId) : null}
                hasThreads={threads !== undefined}
                unread={message.id ? threads?.unread.get(message.id) : undefined}
                hasCards={loadCardImage !== undefined}
                notice={notice?.key === key ? notice.text : undefined}
                on={on}
                bar={
                  hasBar && (
                    <ActionBar
                      {...actionsFor(message)}
                      isOpen={key === open}
                      onOpenChange={(isOpen) => setOpen(isOpen ? key : null)}
                      onDone={() => focusMessage(key)}
                    />
                  )
                }
                form={
                  isEdited && (
                    <Composer
                      to=""
                      suggestFrom={suggestFrom}
                      onSend={() => {}}
                      editing={{
                        body: message.body,
                        mayBeEmpty: message.photos !== undefined,
                        onSave: (body) => onEdit(key, body),
                        onClose: () => finish(key),
                      }}
                    />
                  )
                }
              />
            );
          })}
        </ol>
        {/* Room for the button that lies over the end. */}
        <div className={isPart ? "flex min-h-14 justify-center pb-12" : "hidden"}>
          {newer !== "none" && (
            <button
              type="button"
              aria-disabled={newer === "loading"}
              onClick={() => {
                focusMessage(last?.key);
                part!.onNewer();
              }}
              className="focus-ring min-h-11 rounded-md px-3 text-sm-strong text-club-ink underline underline-offset-4"
            >
              {
                {
                  more: "Load newer messages",
                  loading: "Loading newer messages…",
                  failed: "Newer messages didn’t load. Try again",
                }[newer]
              }
            </button>
          )}
        </div>
      </div>
      <p role="status" className="sr-only">
        {copied}
      </p>
      {asked?.what === "sheet" && askedAbout && (
        <ActionSheet
          {...actionsFor(askedAbout)}
          title={
            askedAbout.authorId === viewerId
              ? "Your message"
              : `Message from ${(people.get(askedAbout.authorId) ?? FORMER_MEMBER).name}`
          }
          quote={messageText(askedAbout, people, channels)}
          onClose={closeAsked}
        />
      )}
      {asked?.what === "who" && askedAbout && (
        <WhoReacted {...{ viewerId, people, nameOf }} reactions={askedAbout.reactions ?? []} onClose={closeAsked} />
      )}
      {viewing && viewed?.photos?.[viewing.index] && !viewed.deleted && (
        <PhotoViewer
          photos={viewed.photos}
          alts={altsOf(viewed, viewerId, people, place)}
          index={viewing.index}
          onIndex={(index) => setViewing({ ...viewing, index })}
          caption={`${(people.get(viewed.authorId) ?? FORMER_MEMBER).name}, ${dayLabel(viewed.createdAt)} ${clockTime(viewed.createdAt)}`}
          onClose={() => closeViewer(viewing)}
        />
      )}
      {deleting !== null && (
        <DeleteDialog
          hasPhotos={messages.some(({ key, photos }) => key === deleting && photos)}
          onDelete={() => onDelete(deleting)}
          onClose={() => finish(deleting)}
        />
      )}
      {newFrom?.key === null && (
        <button
          type="button"
          onClick={() => {
            wantsLine.current = true;
            onLoadNew();
          }}
          className={`${JUMP_BUTTON} top-3 ${isQuiet ? PLAIN : LOUD}`}
        >
          <ArrowUp aria-hidden size={16} strokeWidth={1.75} />
          {isQuiet ? "Jump to the first new one" : newLabel(newFrom.count)}
        </button>
      )}
      {(isPart || !atLatest) && (
        <button
          type="button"
          onClick={() => {
            if (part) return part.onLatest();
            toLatest();
            focusMessage(last?.key);
          }}
          className={`${JUMP_BUTTON} bottom-3 ${unread > 0 && !isQuiet ? LOUD : PLAIN}`}
        >
          <ArrowDown aria-hidden size={16} strokeWidth={1.75} />
          {unread > 0 && !isQuiet ? newLabel(unread) : "Jump to latest"}
        </button>
      )}
    </div>
  );
}

const JUMP_BUTTON =
  "focus-ring absolute left-1/2 flex h-8.5 -translate-x-1/2 items-center gap-1.5 rounded-full px-4 text-sm-strong whitespace-nowrap shadow-md";
const LOUD = "bg-accent text-on-accent";
const PLAIN = "bg-club text-on-club hover:bg-club-active";
const newLabel = (count: number) => `${countLabel(count)} new ${count === 1 ? "message" : "messages"}`;

const isThere = (message?: ViewMessage) => message?.state === "sent" && !message.deleted;
/** Those of the quick reactions are always there. */
const needsNames = ({ reactions }: ViewMessage) => reactions?.some(({ emoji }) => !isQuick(emoji)) ?? false;
const namesOf = ({ id, isPrivate, ...channel }: Mentionable) => ({
  id,
  isPrivate,
  name: "name" in channel ? channel.name : undefined,
});
const todayIs = () => new Date().toDateString();

/** The same functions for as long as the list is there. Each does what the latest one given for it would. */
function useSteady<Handlers extends object>(latest: Handlers): Handlers {
  const current = useRef(latest);
  useLayoutEffect(() => {
    current.current = latest;
  });
  const [steady] = useState(() => {
    const call =
      (name: keyof Handlers) =>
      (...args: unknown[]) =>
        (current.current[name] as (...args: unknown[]) => unknown)(...args);
    return Object.fromEntries(Object.keys(latest).map((name) => [name, call(name as keyof Handlers)])) as Handlers;
  });
  return steady;
}

/** The value it had before, for as long as nothing in it is different. */
function useSame<Value>(value: Value, isSame: (before: Value, after: Value) => boolean): Value {
  const [kept, setKept] = useState(value);
  if (kept === value || isSame(kept, value)) return kept;
  setKept(value);
  return value;
}
