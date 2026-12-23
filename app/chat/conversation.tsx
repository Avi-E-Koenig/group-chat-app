"use client";

import { Lock } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { litThreads, type Tally } from "@/lib/domain/badge";
import type { Club, DirectMessage, OpenChannel, Person } from "@/lib/domain/chat";
import type { Draft } from "@/lib/domain/draft";
import { levelIn } from "@/lib/domain/notify";
import type { ChatSource } from "@/lib/source/chat-source";
import { Announcer } from "./announcer";
import { ChannelDetails } from "./channel-details";
import { Composer, LINK_BUTTON } from "./composer";
import { ConversationHeader } from "./conversation-header";
import { DirectTitle } from "./direct-title";
import { LevelControl, useLevelChoice } from "./level-control";
import { MeetupRow } from "./meetup-row";
import { MessageList } from "./message-list";
import { MessageWindow } from "./message-window";
import { FORMER_MEMBER } from "./people-list";
import { StatusLine } from "./status-line";
import { ThreadPanel } from "./thread-panel";
import { UnreadThreads } from "./thread-summary";
import { useChannel } from "./use-channel";
import { PhotoPlace } from "./use-photos";
import { TABLET, useMedia, WIDE } from "./use-media";
import { usePresent } from "./use-presence";
import { QuietUntil } from "./quiet-until";
import { useQuiet } from "./use-quiet";
import { useUnreadThreads } from "./use-unread";

type Props = {
  source: ChatSource;
  /** One of the two. */
  channel?: OpenChannel;
  direct?: DirectMessage;
  club: Club;
  people: ReadonlyMap<string, Person>;
  unreadElsewhere: Tally;
  onBack: () => void;
  onList: () => void;
  isListOpen: boolean;
  onSearch: () => void;
  /** They left the channel, or it's deleted. */
  onGone: () => void;
  onPerson: (id: string) => void;
  /** They were writing when this opened. */
  autoFocus?: boolean;
  /** Written before the conversation existed, and not sent yet. */
  initial?: Draft;
  /** The message whose thread is open. */
  threadId?: string;
  /** An earlier message to show among its neighbors, in the thread if one is open. `visit` changes with every choice. */
  messageId?: string;
  visit: number;
  /** Opens a thread, or closes it. */
  onThread: (threadId: string | null) => void;
};

/** Give it a `key` per channel, so a draft or a scroll position never carries over. */
export function Conversation(props: Props) {
  const { source, channel, direct } = props;
  const { id } = (channel ?? direct)!;
  const name = channel && (channel.isPrivate ? channel.name : `#${channel.name}`);
  const place = useMemo(() => ({ photos: source.photos, channelId: id, name }), [source, id, name]);
  return (
    <PhotoPlace value={place}>
      <OpenConversation {...props} />
    </PhotoPlace>
  );
}

function OpenConversation(props: Props) {
  const {
    source,
    channel,
    direct,
    club,
    unreadElsewhere,
    onBack,
    onList,
    isListOpen,
    onSearch,
    onGone,
    onPerson,
    autoFocus,
    initial,
    threadId,
    messageId,
    visit,
    onThread,
  } = props;
  const [view, opened] = useChannel(source, (channel ?? direct)!.id);
  const other = (direct?.personId && props.people.get(direct.personId)) || FORMER_MEMBER;
  const isClosed = direct?.personId === null;
  // Whoever left stays a former member in here, also when they have come back to the club since.
  const people = useMemo(
    () => (isClosed ? new Map([...props.people].filter(([id]) => id === source.viewerId)) : props.people),
    [isClosed, props.people, source.viewerId],
  );
  const nameOf = (id: string) => people.get(id)?.name.split(" ")[0] ?? "Someone";
  const present = usePresent();
  const inChannel = new Set(channel && [source.viewerId, ...channel.memberIds]);
  const online = [...present].flatMap(([id, state]) => (state === "online" && inChannel.has(id) ? [id] : []));
  const mentionable = useMemo(() => [...club.channels, ...club.unjoined], [club]);
  const memberIds = channel ? channel.memberIds : [source.viewerId, other.id];
  const suggestFrom = { people, memberIds, viewerId: source.viewerId, channels: mentionable };
  const label = !channel ? other.name : channel.isPrivate ? channel.name : `#${channel.name}`;
  const hasThread = threadId !== undefined && channel !== undefined && view.status !== "no-access";
  // Below `wide` the thread lies over the conversation, and on phones it covers all of it.
  const isOver = !useMedia(WIDE);
  const isPhone = !useMedia(TABLET);
  const width = isPhone ? "phone" : isOver ? "over" : "beside";
  const level = channel ? levelIn(club, channel) : (direct?.level ?? "everything");
  const choice = useLevelChoice(source, (channel ?? direct)!.id);
  const detailsButton = useRef<HTMLButtonElement>(null);
  const isQuiet = useQuiet(source);
  const allThreads = litThreads(useUnreadThreads(source), channel?.id ?? "", { level, isQuiet });
  const unreadThreads = [...allThreads].filter(([id]) => id !== threadId);
  /** They came back from an earlier message, with a button that is gone now. */
  const [isBack, setIsBack] = useState(false);
  const isAway = messageId !== undefined && !hasThread;
  function toLatest(takesFocus: boolean) {
    setIsBack(takesFocus);
    onThread(null);
  }
  const { frame, thread, openThread } = useThreadFocus(hasThread ? threadId : undefined, width, onThread);

  const shared = {
    viewerId: source.viewerId,
    people,
    channels: mentionable,
    mayDeleteAny: channel !== undefined && club.role !== "member",
    onPerson,
    isClosed,
    suggestFrom,
    loadCardImage: (cardId: string) => source.cardImages.load((channel ?? direct)!.id, cardId),
    threads: channel && { unread: allThreads, onOpen: openThread },
  };

  return (
    <div ref={frame} className="relative isolate flex min-h-0 min-w-0 flex-1">
      <section
        aria-label={label}
        inert={hasThread && isOver}
        className="flex min-h-0 min-w-0 flex-1 flex-col bg-ground text-ink"
      >
        <ConversationHeader
          title={channel ? <ChannelTitle channel={channel} /> : <DirectTitle person={other} />}
          topic={channel?.topic}
          isMuted={channel && level === "muted"}
          unreadElsewhere={unreadElsewhere}
          {...{ onBack, onList, isListOpen, onSearch }}
        >
          {!isClosed && <LevelControl {...{ club, channel, direct, choice, label, detailsButton }} />}
          {channel && (
            <ChannelDetails {...{ source, club, channel, people, choice, onGone, onPerson }} button={detailsButton} />
          )}
        </ConversationHeader>
        {channel && <MeetupRow {...{ source, club, channel, people }} />}

        <UnreadThreads threads={unreadThreads} onOpen={openThread} />

        {direct?.personId && <QuietUntil source={source} person={other} />}

        {online.length > 0 && (
          <p
            data-testid="online"
            className="truncate border-b border-rule px-4 py-2 text-sm text-ink-2 tablet:px-6 desktop:px-8"
          >
            <span aria-hidden className="mr-2 inline-block size-2.5 rounded-full bg-presence" />
            <span className="font-semibold text-ink">{online.length} online</span>{" "}
            {online.map((id) => (id === source.viewerId ? "you" : nameOf(id))).join(", ")}
          </p>
        )}

        {isAway && view.status !== "no-access" ? (
          <MessageWindow
            key={`${messageId} ${visit}`}
            {...shared}
            {...{ source, messageId }}
            channelId={(channel ?? direct)!.id}
            onLatest={() => toLatest(true)}
          />
        ) : view.status === "ready" ? (
          view.messages.length > 0 ? (
            <MessageList
              {...shared}
              messages={view.messages}
              older={view.older}
              onOlder={opened.loadOlder}
              unread={view.unread}
              isQuiet={isQuiet}
              newFrom={view.newFrom}
              onLoadNew={opened.loadNew}
              onLook={opened.looked}
              onRetry={opened.retry}
              onDiscard={opened.discard}
              onEdit={opened.edit}
              onDelete={opened.remove}
              onReact={opened.react}
              takesFocus={isBack}
              // Someone sent to one message in a thread hasn't come to read the channel next to it.
              isCovered={hasThread && (isOver || messageId !== undefined)}
            />
          ) : (
            <p className="flex flex-1 items-end px-4 py-6 text-base text-ink-2 tablet:px-6 desktop:px-8">
              {view.older === "none" ? (
                `This is the start of ${label}.`
              ) : view.older === "failed" ? (
                // One busy thread can fill the whole first page.
                <button type="button" onClick={opened.loadOlder} className={LINK_BUTTON}>
                  Older messages didn’t load. Try again
                </button>
              ) : (
                "Loading messages…"
              )}
            </p>
          )
        ) : (
          <p className="flex-1 px-4 py-6 text-base text-ink-2 tablet:px-6 desktop:px-8">
            {view.status === "loading" ? "Loading messages…" : "This isn’t open to you any more."}
          </p>
        )}
        <Announcer view={view} viewerId={source.viewerId} people={people} channels={mentionable} />

        <StatusLine connection={view.connection} typing={view.typing.map(nameOf)} />
        {isClosed ? (
          <p className="border-t border-rule px-4 py-4 text-sm text-ink-2 tablet:px-6 desktop:px-8">
            They’ve left the club, so nobody can write here any more. You can still read it.
          </p>
        ) : (
          view.status !== "no-access" && (
            <Composer
              to={label}
              suggestFrom={suggestFrom}
              canAddPhotos={source.photos.canAdd}
              onSend={(body, photos) => {
                opened.send(body, photos);
                if (isAway) toLatest(false);
              }}
              onTyped={opened.typed}
              autoFocus={autoFocus}
              initial={initial}
            />
          )
        )}
      </section>
      {hasThread && (
        <>
          {/* Escape does the same by keyboard. */}
          <div
            onClick={() => onThread(null)}
            className="absolute inset-0 z-10 hidden bg-shell/40 tablet:block wide:hidden"
          />
          <ThreadPanel
            key={threadId}
            {...{ source, threadId, label, people, suggestFrom, isOver, onPerson, messageId, visit }}
            onLatest={() => onThread(threadId)}
            channelId={channel.id}
            parent={view.messages.find(({ id }) => id === threadId)}
            channels={mentionable}
            frame={thread}
            mayDeleteAny={club.role !== "member"}
            onClose={() => onThread(null)}
          />
        </>
      )}
    </div>
  );
}

/** Opening a thread moves the focus into it, and closing it gives the focus back to the message it hangs from. */
function useThreadFocus(threadId: string | undefined, width: string, onThread: (threadId: string) => void) {
  const frame = useRef<HTMLDivElement>(null);
  const thread = useRef<HTMLElement>(null);
  /** They chose it here. After a reload, or Back, the focus stays where the browser puts it. */
  const isAsked = useRef(false);
  const before = useRef(threadId);
  useEffect(() => {
    const closed = before.current;
    before.current = threadId;
    if (threadId !== undefined) {
      if (!isAsked.current) return;
      isAsked.current = false;
      // On a touch screen, the field would bring up the keyboard over what they came to read.
      const field = window.matchMedia("(hover: hover)").matches && thread.current?.querySelector("textarea");
      if (field) field.focus();
      else focusClose(thread.current);
      return;
    }
    if (closed === undefined || !isFocusLost()) return;
    const find = (selector: string) => frame.current?.querySelector<HTMLElement>(selector);
    (find(`[data-thread="${CSS.escape(closed)}"]`) ?? find('[data-message][tabindex="0"]'))?.focus();
  }, [threadId]);
  // Another width can hide the button that had the focus, or put the conversation out of reach.
  const wasWidth = useRef(width);
  useEffect(() => {
    if (wasWidth.current === width) return;
    wasWidth.current = width;
    if (!thread.current) return;
    // The browser lets go of what can't be focused any more only after drawing the page.
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => isFocusLost() && focusClose(thread.current));
    });
    return () => cancelAnimationFrame(frame);
  }, [width]);
  function openThread(id: string) {
    isAsked.current = true;
    onThread(id);
  }
  return { frame, thread, openThread };
}

const ChannelTitle = ({ channel }: { channel: OpenChannel }) => (
  <>
    {channel.isPrivate ? (
      <Lock role="img" aria-label="Private channel:" size={20} className="shrink-0 text-accent tablet:text-club-ink" />
    ) : (
      <span aria-hidden className="text-accent tablet:text-club-ink">
        #
      </span>
    )}
    <span className="truncate">{channel.name}</span>
  </>
);

const isFocusLost = () => !document.activeElement || document.activeElement === document.body;

/** One for phones and one for the rest. The hidden one can't take the focus. */
function focusClose(thread: HTMLElement | null) {
  for (const button of thread?.querySelectorAll<HTMLElement>("[data-close-thread]") ?? []) button.focus();
}
