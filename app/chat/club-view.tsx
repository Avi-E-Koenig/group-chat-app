"use client";

import { BookOpen, Clapperboard, Footprints, Gamepad2, Lock } from "lucide-react";
import { usePathname, useSearchParams } from "next/navigation";
import { type ReactNode, useMemo } from "react";
import { type Club, isOpen, type OpenChannel, type Person } from "@/lib/domain/chat";
import type { ChatSource } from "@/lib/source/chat-source";
import type { Counts } from "@/lib/source/unread";
import { CountBadge, countText } from "./count-badge";
import { Conversation } from "./conversation";
import { useUnread } from "./use-unread";

const CRESTS = { run: Footprints, game: Gamepad2, book: BookOpen, film: Clapperboard };

type Props = {
  source: ChatSource;
  club: Club;
  people: Person[];
  /** The first channel, unless this says otherwise. */
  startChannelId?: string;
  /** Shown at the foot of the channel list. */
  account?: ReactNode;
};

/**
 * One club, for members and guests alike. The open channel lives in the address, so Back works on phones,
 * where the channel list and the conversation take turns: no `channel` there means the list.
 */
export function ClubView({ source, club, people, startChannelId, account }: Props) {
  const pathname = usePathname();
  const params = useSearchParams();
  const byId = useMemo(() => new Map(people.map((person) => [person.id, person])), [people]);
  const Crest = CRESTS[club.crest as keyof typeof CRESTS] ?? Footprints;

  const open = club.channels.filter(isOpen);
  const listOnPhone = params.get("view") === "channels";
  const channel =
    open.find(({ id }) => id === params.get("channel")) ?? open.find(({ id }) => id === startChannelId) ?? open[0];

  const unread = useUnread(source);
  const elsewhere = open.reduce(
    (sum, { id }) => {
      const counts = id === channel?.id ? undefined : unread.get(id);
      return counts ? { count: sum.count + counts.count, mentions: sum.mentions + counts.mentions } : sum;
    },
    { count: 0, mentions: 0 },
  );

  const show = (search: string) => window.history.pushState(null, "", `${pathname}?${search}`);

  return (
    <div data-club={club.colorPair} className="flex min-h-0 flex-1">
      <nav
        aria-label={`${club.name} channels`}
        className={`${listOnPhone ? "flex" : "hidden"} w-full shrink-0 flex-col gap-6 overflow-y-auto bg-club p-4 text-on-club-muted [--focus-color:var(--accent)] tablet:flex tablet:w-68`}
      >
        <div className="flex items-center gap-3">
          <span className="grid size-10 shrink-0 place-items-center rounded-md bg-accent text-club">
            <Crest aria-hidden size={22} strokeWidth={2.25} />
          </span>
          <div className="min-w-0">
            <h2 className="truncate font-display text-display-md text-on-club">{club.name}</h2>
            <p className="text-sm">{club.memberIds.length} members</p>
          </div>
        </div>
        <div>
          <h3 className="px-2.5 pb-2 font-display text-display-2xs uppercase">Channels</h3>
          <ul className="flex flex-col gap-1 tablet:gap-0.5">
            {club.channels.map((item) => (
              <li key={item.id}>
                {isOpen(item) ? (
                  <ChannelLink
                    channel={item}
                    href={`${pathname}?channel=${item.id}`}
                    current={item.id === channel?.id}
                    unread={unread.get(item.id)}
                    onOpen={() => show(`channel=${item.id}`)}
                  />
                ) : (
                  <span className="flex min-h-8 items-center gap-2 px-2.5 text-sm">
                    <Lock aria-hidden size={16} strokeWidth={1.75} />
                    private channel
                  </span>
                )}
              </li>
            ))}
          </ul>
        </div>
        {account && <div className="mt-auto">{account}</div>}
      </nav>
      <main className={`${listOnPhone ? "hidden" : "flex"} min-h-0 min-w-0 flex-1 tablet:flex`}>
        {channel ? (
          <Conversation
            key={channel.id}
            source={source}
            channel={channel}
            club={club}
            people={byId}
            unreadElsewhere={elsewhere}
            onBack={() => show("view=channels")}
          />
        ) : (
          <p className="p-8 text-base text-ink-2">You’re not in any of this club’s channels yet.</p>
        )}
      </main>
    </div>
  );
}

function ChannelLink({ channel, href, current, unread, onOpen }: ChannelLinkProps) {
  return (
    <a
      href={href}
      aria-current={current ? "page" : undefined}
      onClick={(event) => {
        // Modified clicks still open a new tab.
        if (event.metaKey || event.ctrlKey || event.shiftKey) return;
        event.preventDefault();
        onOpen();
      }}
      className={`focus-ring flex min-h-11 items-center gap-2 rounded-sm px-2.5 tablet:min-h-8 ${
        current
          ? "bg-club-active text-sm-strong text-on-club"
          : unread
            ? "text-sm-strong text-on-club hover:bg-club-deep"
            : "text-sm hover:bg-club-deep"
      }`}
    >
      {channel.isPrivate ? (
        <Lock role="img" aria-label="Private:" size={16} strokeWidth={1.75} />
      ) : (
        <span aria-hidden className="w-4 text-center">
          #
        </span>
      )}
      <span className="truncate">{channel.name}</span>
      {unread && (
        // From tablets up, the open channel is on screen next to this and says for itself what's new.
        <span className={`ml-auto ${current ? "tablet:hidden" : ""}`}>
          <span aria-hidden>
            <CountBadge {...unread} />
          </span>
          <span className="sr-only">, {countText(unread)}</span>
        </span>
      )}
    </a>
  );
}

type ChannelLinkProps = {
  channel: OpenChannel;
  href: string;
  current: boolean;
  unread: Counts | undefined;
  onOpen: () => void;
};
