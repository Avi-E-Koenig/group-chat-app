"use client";

import { Lock } from "lucide-react";
import { type ReactNode, useMemo } from "react";
import { type Club, isOpen, type OpenChannel, type Person } from "@/lib/domain/chat";
import type { ChatSource } from "@/lib/source/chat-source";
import type { Counts } from "@/lib/source/unread";
import { ClubSwitcher, sumCounts } from "./club-switcher";
import { Conversation } from "./conversation";
import { CountBadge, countText } from "./count-badge";
import { Crest } from "./crest";
import { findPlace, linkTo, type Place, type Start, useSegments } from "./place";
import { useUnread } from "./use-unread";

type Props = {
  source: ChatSource;
  clubs: Club[];
  /** From all the clubs together. */
  people: Person[];
  /** The address everything here hangs under. */
  base: string;
  /** What opens at `base` itself, if not the first club. */
  start?: Start;
  /** Shown at the foot of the channel list. */
  account?: ReactNode;
};

/** For members and guests alike. Which club and channel are open lives in the address, so Back works. */
export function ClubsView({ source, clubs, people, base, start, account }: Props) {
  const place = findPlace(clubs, useSegments(base), start);
  const unread = useUnread(source);
  const switcher = <ClubSwitcher clubs={clubs} currentId={place?.club.id} base={base} unread={unread} />;

  if (!place) {
    return (
      <div className="flex min-h-0 flex-1 flex-col tablet:flex-row">
        {switcher}
        <main className="flex flex-col items-start gap-3 px-4 py-10 tablet:px-8">
          <h1 className="font-display text-display-md">There’s nothing here for you</h1>
          <p className="text-base text-ink-2">
            The club or channel may be gone, or you’re not in it. If someone sent you here, ask them.
          </p>
          <a {...linkTo(base)} className="focus-ring rounded-xs py-2 text-base underline underline-offset-4">
            Go to your clubs
          </a>
        </main>
      </div>
    );
  }
  return <ClubView {...{ source, place, people, base, account, unread, switcher }} />;
}

type ClubViewProps = Pick<Props, "source" | "people" | "base" | "account"> & {
  place: Place;
  unread: ReadonlyMap<string, Counts>;
  switcher: ReactNode;
};

const CLUB_NAME = "truncate font-display text-display-md text-on-club";

function ClubView({ source, place, people, base, account, unread, switcher }: ClubViewProps) {
  const { club, channel, isListOnPhone } = place;
  // Someone who left this club is a former member here, even if they are in another one of the viewer's clubs.
  const byId = useMemo(() => {
    const here = new Set([...club.memberIds, source.viewerId]);
    return new Map(people.filter(({ id }) => here.has(id)).map((person) => [person.id, person]));
  }, [people, club, source]);
  const clubHref = `${base}/${club.id}`;

  return (
    <main className="flex min-h-0 flex-1">
      <div
        className={`${isListOnPhone ? "flex" : "hidden"} min-h-0 w-full flex-col tablet:flex tablet:w-auto tablet:flex-row`}
      >
        {switcher}
        <nav
          data-club={club.colorPair}
          aria-label={`${club.name} channels`}
          className="flex min-h-0 flex-1 flex-col gap-6 overflow-y-auto bg-club p-4 text-on-club-muted [--focus-color:var(--accent)] tablet:w-68 tablet:flex-none"
        >
          <div className="flex items-center gap-3">
            <span className="grid size-10 shrink-0 place-items-center rounded-md bg-accent text-club">
              <Crest name={club.crest} size={22} />
            </span>
            <div className="min-w-0">
              {/* On a phone the list is a screen of its own, so it needs the page's main heading. */}
              {isListOnPhone && <h1 className={`${CLUB_NAME} tablet:hidden`}>{club.name}</h1>}
              <h2 className={`${CLUB_NAME} ${isListOnPhone ? "hidden tablet:block" : ""}`}>{club.name}</h2>
              <p className="text-sm">{club.memberIds.length} members</p>
            </div>
          </div>
          <div>
            <h2 className="px-2.5 pb-2 font-display text-display-2xs uppercase">Channels</h2>
            <ul className="flex flex-col gap-1 tablet:gap-0.5">
              {club.channels.map((item) => (
                <li key={item.id}>
                  {isOpen(item) ? (
                    <ChannelLink
                      channel={item}
                      href={`${clubHref}/${item.id}`}
                      current={item.id === channel?.id}
                      unread={unread.get(item.id)}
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
      </div>
      <div
        data-club={club.colorPair}
        className={`${isListOnPhone ? "hidden" : "flex"} min-h-0 min-w-0 flex-1 tablet:flex`}
      >
        {channel ? (
          <Conversation
            key={channel.id}
            source={source}
            channel={channel}
            club={club}
            people={byId}
            unreadElsewhere={sumCounts(club, unread, channel.id)}
            onBack={() => window.history.pushState(null, "", clubHref)}
          />
        ) : (
          <p className="p-8 text-base text-ink-2">You’re not in any of this club’s channels yet.</p>
        )}
      </div>
    </main>
  );
}

function ChannelLink({ channel, href, current, unread }: ChannelLinkProps) {
  return (
    <a
      {...linkTo(href)}
      aria-current={current ? "page" : undefined}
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
};
