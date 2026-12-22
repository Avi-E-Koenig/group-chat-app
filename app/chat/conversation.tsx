"use client";

import { ArrowLeft, Lock, WifiOff } from "lucide-react";
import { useMemo } from "react";
import type { Club, OpenChannel, Person } from "@/lib/domain/chat";
import type { ChatSource } from "@/lib/source/chat-source";
import type { Counts } from "@/lib/source/unread";
import { Announcer } from "./announcer";
import { ChannelDetails } from "./channel-details";
import { Composer } from "./composer";
import { CountBadge, countText } from "./count-badge";
import { MessageList } from "./message-list";
import { useChannel } from "./use-channel";

type Props = {
  source: ChatSource;
  channel: OpenChannel;
  club: Club;
  people: ReadonlyMap<string, Person>;
  /** In the club's other channels. */
  unreadElsewhere: Counts;
  onBack: () => void;
  /** They left the channel, or it's deleted. */
  onGone: () => void;
};

/** Give it a `key` per channel, so a draft or a scroll position never carries over. */
export function Conversation({ source, channel, club, people, unreadElsewhere, onBack, onGone }: Props) {
  const [view, opened] = useChannel(source, channel.id);
  const nameOf = (id: string) => people.get(id)?.name.split(" ")[0] ?? "Someone";
  const online = view.online.filter((id) => id === source.viewerId || club.memberIds.includes(id));
  const mentionable = useMemo(() => [...club.channels, ...club.unjoined], [club]);
  const suggestFrom = { people, memberIds: channel.memberIds, viewerId: source.viewerId, channels: mentionable };
  const label = channel.isPrivate ? channel.name : `#${channel.name}`;

  return (
    <section aria-label={label} className="flex min-h-0 min-w-0 flex-1 flex-col bg-ground text-ink">
      <header className="flex min-h-14 items-center gap-2 bg-club px-2 text-on-club [--focus-color:var(--accent)] tablet:gap-3 tablet:border-b tablet:border-rule tablet:bg-ground tablet:px-6 tablet:py-4 tablet:text-ink tablet:[--focus-color:var(--club-ink)] desktop:px-8">
        <button
          type="button"
          onClick={onBack}
          className="focus-ring flex h-11 min-w-11 shrink-0 items-center justify-center gap-1 rounded-md tablet:hidden"
        >
          <ArrowLeft aria-hidden size={20} strokeWidth={1.75} />
          <span className="sr-only">
            Back to channels{unreadElsewhere.count > 0 && `, ${countText(unreadElsewhere)}`}
          </span>
          {unreadElsewhere.count > 0 && (
            <span aria-hidden>
              <CountBadge {...unreadElsewhere} />
            </span>
          )}
        </button>
        <div className="min-w-0 flex-1">
          <h1 className="flex items-center gap-1 truncate font-display text-[1.5rem] leading-tight font-bold tablet:text-[1.875rem] desktop:text-display-lg desktop:leading-tight">
            {channel.isPrivate ? (
              <Lock role="img" aria-label="Private channel:" size={20} className="text-accent tablet:text-club-ink" />
            ) : (
              <span aria-hidden className="text-accent tablet:text-club-ink">
                #
              </span>
            )}
            {channel.name}
          </h1>
          <p className="hidden truncate pt-0.5 text-sm text-ink-2 desktop:block">{channel.topic}</p>
        </div>
        <ChannelDetails {...{ source, club, channel, people, online, onGone }} />
      </header>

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
            mayDeleteAny={club.role !== "member"}
            suggestFrom={suggestFrom}
          />
        ) : (
          <p className="flex flex-1 items-end px-4 py-6 text-base text-ink-2 tablet:px-6 desktop:px-8">
            This is the start of {label}.
          </p>
        )
      ) : (
        <p className="flex-1 px-4 py-6 text-base text-ink-2 tablet:px-6 desktop:px-8">
          {view.status === "loading" ? "Loading messages…" : "You’re not in this channel."}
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
      {view.status !== "no-access" && (
        <Composer to={label} suggestFrom={suggestFrom} onSend={opened.send} onTyped={opened.typed} />
      )}
    </section>
  );
}

function typingText(names: string[]): string {
  if (names.length === 1) return `${names[0]} is typing…`;
  if (names.length === 2) return `${names[0]} and ${names[1]} are typing…`;
  return "Several people are typing…";
}
