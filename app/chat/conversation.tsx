"use client";

import { Lock, WifiOff } from "lucide-react";
import { useMemo } from "react";
import type { Club, DirectMessage, OpenChannel, Person } from "@/lib/domain/chat";
import type { Draft } from "@/lib/domain/draft";
import type { ChatSource } from "@/lib/source/chat-source";
import { Announcer } from "./announcer";
import { ChannelDetails } from "./channel-details";
import { Composer } from "./composer";
import { ConversationHeader } from "./conversation-header";
import type { Tally } from "./count-badge";
import { DirectTitle } from "./direct-title";
import { MeetupRow } from "./meetup-row";
import { MessageList } from "./message-list";
import { FORMER_MEMBER } from "./people-list";
import { useChannel } from "./use-channel";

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
  /** They left the channel, or it's deleted. */
  onGone: () => void;
  onPerson: (id: string) => void;
  /** They were writing when this opened. */
  autoFocus?: boolean;
  /** Written before the conversation existed, and not sent yet. */
  initial?: Draft;
};

/** Give it a `key` per channel, so a draft or a scroll position never carries over. */
export function Conversation(props: Props) {
  const {
    source,
    channel,
    direct,
    club,
    unreadElsewhere,
    onBack,
    onList,
    isListOpen,
    onGone,
    onPerson,
    autoFocus,
    initial,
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
  // In a direct message it would only say who has it open. Stage 4 brings who is around at all.
  const online = channel ? view.online.filter((id) => id === source.viewerId || club.memberIds.includes(id)) : [];
  const mentionable = useMemo(() => [...club.channels, ...club.unjoined], [club]);
  const memberIds = channel ? channel.memberIds : [source.viewerId, other.id];
  const suggestFrom = { people, memberIds, viewerId: source.viewerId, channels: mentionable };
  const label = !channel ? other.name : channel.isPrivate ? channel.name : `#${channel.name}`;

  return (
    <section aria-label={label} className="flex min-h-0 min-w-0 flex-1 flex-col bg-ground text-ink">
      <ConversationHeader
        title={channel ? <ChannelTitle channel={channel} /> : <DirectTitle person={other} />}
        topic={channel?.topic}
        unreadElsewhere={unreadElsewhere}
        {...{ onBack, onList, isListOpen }}
      >
        {channel && <ChannelDetails {...{ source, club, channel, people, online, onGone, onPerson }} />}
      </ConversationHeader>
      {channel && <MeetupRow {...{ source, club, channel, people }} />}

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

      {view.status === "ready" ? (
        view.messages.length > 0 ? (
          <MessageList
            messages={view.messages}
            viewerId={source.viewerId}
            people={people}
            channels={mentionable}
            online={online}
            older={view.older}
            onOlder={opened.loadOlder}
            unread={view.unread}
            newFrom={view.newFrom}
            onLoadNew={opened.loadNew}
            onLook={opened.looked}
            onRetry={opened.retry}
            onDiscard={opened.discard}
            onEdit={opened.edit}
            onDelete={opened.remove}
            onReact={opened.react}
            mayDeleteAny={channel !== undefined && club.role !== "member"}
            onPerson={onPerson}
            isClosed={isClosed}
            suggestFrom={suggestFrom}
          />
        ) : (
          <p className="flex flex-1 items-end px-4 py-6 text-base text-ink-2 tablet:px-6 desktop:px-8">
            This is the start of {label}.
          </p>
        )
      ) : (
        <p className="flex-1 px-4 py-6 text-base text-ink-2 tablet:px-6 desktop:px-8">
          {view.status === "loading" ? "Loading messages…" : "This isn’t open to you any more."}
        </p>
      )}
      <p role="status" className="sr-only">
        {view.connection === "offline" ? "You’re offline" : view.connection === "reconnecting" ? "Reconnecting" : ""}
      </p>
      <Announcer view={view} viewerId={source.viewerId} people={people} channels={mentionable} />

      <p className="flex h-7 items-center gap-2 px-4 text-xs text-ink-2 tablet:px-6 desktop:px-8">
        {view.connection === "connected" ? (
          view.typing.length > 0 && (
            <>
              <span aria-hidden className="typing-dots flex gap-0.75 rounded-md bg-card px-2 py-1.5">
                <i />
                <i />
                <i />
              </span>
              {typingText(view.typing.map(nameOf))}
            </>
          )
        ) : (
          <>
            <WifiOff aria-hidden size={14} strokeWidth={1.75} />
            {view.connection === "offline" ? "You’re offline. New messages will wait." : "Reconnecting…"}
          </>
        )}
      </p>
      {isClosed ? (
        <p className="border-t border-rule px-4 py-4 text-sm text-ink-2 tablet:px-6 desktop:px-8">
          They’ve left the club, so nobody can write here any more. You can still read it.
        </p>
      ) : (
        view.status !== "no-access" && (
          <Composer
            to={label}
            suggestFrom={suggestFrom}
            onSend={opened.send}
            onTyped={opened.typed}
            autoFocus={autoFocus}
            initial={initial}
          />
        )
      )}
    </section>
  );
}

const ChannelTitle = ({ channel }: { channel: OpenChannel }) => (
  <>
    {channel.isPrivate ? (
      <Lock role="img" aria-label="Private channel:" size={20} className="text-accent tablet:text-club-ink" />
    ) : (
      <span aria-hidden className="text-accent tablet:text-club-ink">
        #
      </span>
    )}
    {channel.name}
  </>
);

function typingText(names: string[]): string {
  if (names.length === 1) return `${names[0]} is typing…`;
  if (names.length === 2) return `${names[0]} and ${names[1]} are typing…`;
  return "Several people are typing…";
}
