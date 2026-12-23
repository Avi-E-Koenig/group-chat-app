"use client";

import { Check, Lock, Search } from "lucide-react";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { type Badge, badgesOf, isLit, newActivity, sumBadges, threadBadge } from "@/lib/domain/badge";
import { isOpen, type OpenChannel, type Person } from "@/lib/domain/chat";
import type { Draft } from "@/lib/domain/draft";
import { type Level, levelIn } from "@/lib/domain/notify";
import type { ChatSource } from "@/lib/source/chat-source";
import type { ThreadCounts } from "@/lib/source/unread";
import { ActivityPage } from "./activity-page";
import { ClubActions } from "./club-actions";
import { ClubMembers } from "./club-members";
import { ClubSwitcher } from "./club-switcher";
import { Conversation } from "./conversation";
import { UnreadBadge } from "./count-badge";
import { Crest } from "./crest";
import { DirectMessages } from "./direct-messages";
import { JumpDialog } from "./jump-dialog";
import { sortChannels } from "./list-order";
import { MutedMark } from "./level-control";
import { NO_MESSAGE, NO_MESSAGE_WHY } from "./message-window";
import { NewChannel } from "./new-channel";
import { NewDirect } from "./new-direct";
import { OtherChannels } from "./other-channels";
import { PersonCard } from "./person-card";
import { ACTIVITY, findPlace, linkTo, NEW, type Place, SETTINGS, type Start, useMessageId, useSegments } from "./place";
import { StartClub } from "./start-club";
import { useNewActivity } from "./use-activity";
import { useHome } from "./use-home";
import { useListOverlay } from "./use-list-overlay";
import { PresenceProvider } from "./use-presence";
import { useQuiet } from "./use-quiet";
import { useMoved, useUnread, useUnreadThreads } from "./use-unread";

type Props = {
  source: ChatSource;
  /** The address everything here hangs under. */
  base: string;
  /** What opens at `base` itself, if not the first club. */
  start?: Start;
  /** How to get into a club that exists. */
  join: ReactNode;
  /** Shown at the foot of the channel list. */
  account?: ReactNode;
  /** What opens at `/settings`. */
  settings: ReactNode;
};

/** For members and guests alike. Which club and channel are open lives in the address, so Back works. */
export function ClubsView({ source, base, start, join, account, settings }: Props) {
  const { clubs, people } = useHome(source);
  const segments = useSegments(base);
  const messageId = useMessageId();
  /** Counts the visits to messages, so that choosing the same one again leads back to it. */
  const [visit, setVisit] = useState(0);
  const isNew = segments.length === 1 && segments[0] === NEW;
  const isStart = isNew || (clubs.length === 0 && segments.length === 0);
  const isSettings = segments.length === 1 && segments[0] === SETTINGS;
  const isActivity = segments.length === 1 && segments[0] === ACTIVITY;
  /** Noted when they leave a club. While they are in it, its own address stays what it was, or Back would do nothing. */
  const [last, setLast] = useState<Record<string, string>>({});
  /** The conversations they had open, the latest first. */
  const [recent, setRecent] = useState<string[]>([]);
  const [open, setOpen] = useState<{ clubId: string; id: string } | null>(null);
  const isOwnPage = isStart || isSettings || isActivity;
  const place = isOwnPage ? null : findPlace(clubs, segments, { viewerId: source.viewerId, start, last });
  const openId = place?.channel?.id ?? place?.direct?.id;
  if (open && open.clubId !== place?.club.id) {
    setLast({ ...last, [open.clubId]: open.id });
    setOpen(null);
  } else if (place && openId && segments.length > 1 && open?.id !== openId) {
    setOpen({ clubId: place.club.id, id: openId });
    setRecent([openId, ...recent.filter((id) => id !== openId)].slice(0, 12));
  }
  const [jumping, setJumping] = useState(false);
  const unread = useUnread(source);
  const isQuiet = useQuiet(source);
  /** Everything below shows these, and never the counts themselves. */
  const badges = useMemo(() => badgesOf(clubs, unread, isQuiet), [clubs, unread, isQuiet]);
  const news = newActivity(useNewActivity(source), clubs, isQuiet);
  const moved = useMoved(source);
  /** Off again after a reload, so nobody wonders where their channels went. */
  const [unreadOnly, setUnreadOnly] = useState(false);
  const frame = useRef<HTMLDivElement>(null);
  /** Set when whatever had the focus is about to go, so that the club can take it. */
  const focusNext = useRef<string | null>(null);
  useEffect(() => {
    if (focusNext.current === null || focusNext.current !== (isStart ? NEW : place?.club.id)) return;
    focusNext.current = null;
    frame.current?.querySelector<HTMLElement>(isStart ? "main input" : "[aria-current=true]")?.focus();
  }, [place, isStart]);
  const here = segments.join("/");
  useEffect(() => {
    if (focusNext.current !== here || !here.includes("/")) return;
    focusNext.current = null;
    // On a phone, the message field would bring up the keyboard over what they came to read.
    const isWide = window.matchMedia("(min-width: 47.5rem)").matches;
    const main = frame.current?.querySelector("main");
    (main?.querySelector<HTMLElement>(isWide ? "textarea" : "[data-back]") ?? main?.querySelector("button"))?.focus();
  }, [here]);
  // Once the conversation with someone exists it has an address of its own, which outlasts their membership.
  const settled = segments[1]?.startsWith("@") && place?.direct?.id ? `${place.club.id}/${place.direct.id}` : null;
  useEffect(() => {
    if (settled) window.history.replaceState(null, "", `${base}/${settled}${window.location.search}`);
  }, [settled, base]);
  function openClub(clubId: string) {
    focusNext.current = clubId;
    window.history.pushState(null, "", `${base}/${clubId}`);
  }
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() !== "k" || !(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey)
        return;
      event.preventDefault();
      if (!document.querySelector("dialog[open]")) setJumping(true);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);
  function jump(path: string) {
    if (!path.includes("/")) return openClub(path);
    if (path.includes("?")) {
      // The message takes the focus once it is there.
      setVisit((visit) => visit + 1);
      if (`${window.location.pathname}${window.location.search}` === `${base}/${path}`) return;
    } else focusNext.current = path;
    window.history.pushState(null, "", `${base}/${path}`);
  }
  /** Off to the club, or without one to starting one. Not if they have gone elsewhere since, with Back for example. */
  function leave(left: string, clubId?: string) {
    const isHere = `${window.location.pathname}/`.startsWith(`${base}/${left}/`);
    if (!isHere && window.location.pathname !== base) return;
    if (clubId) return openClub(clubId);
    focusNext.current = NEW;
    window.history.pushState(null, "", base);
  }

  return (
    <PresenceProvider source={source} clubId={place?.club.id}>
      <div ref={frame} className="flex min-h-0 flex-1 flex-col tablet:flex-row">
        <ClubSwitcher
          clubs={clubs}
          currentId={place?.club.id}
          base={base}
          {...{ badges, news, isActivity }}
          className={place && !place.isListOnPhone ? "hidden tablet:block" : ""}
        />
        {isSettings ? (
          settings
        ) : isActivity ? (
          <ActivityPage {...{ source, base }} onGo={jump} />
        ) : place ? (
          <ClubView
            {...{ source, place, people, base, account, badges, isQuiet, moved, unreadOnly, visit }}
            messageId={segments.length > 1 ? messageId : undefined}
            onUnreadOnly={setUnreadOnly}
            onJump={() => setJumping(true)}
            onLeave={leave}
          />
        ) : (
          <main className="relative flex min-h-0 flex-1 flex-col items-start gap-10 overflow-y-auto px-4 py-10 tablet:px-8">
            {isStart ? (
              <StartClub clubs={source.clubs} isFirst={clubs.length === 0} onCreated={openClub} join={join} />
            ) : (
              <NothingHere base={base} isMessage={messageId !== undefined} />
            )}
            {account && (
              <div className="w-full max-w-105 rounded-md bg-club p-3 [--focus-color:var(--accent)]">{account}</div>
            )}
          </main>
        )}
        {jumping && (
          <JumpDialog
            // Back and Forward can lead to another club, and what was found belongs to this one.
            key={place?.club.id}
            {...{ source, badges, recent }}
            clubId={place?.club.id}
            currentId={openId}
            onGo={jump}
            onClose={() => setJumping(false)}
          />
        )}
      </div>
    </PresenceProvider>
  );
}

const NothingHere = ({ base, isMessage }: { base: string; isMessage: boolean }) => (
  <div className="flex flex-col items-start gap-3">
    <h1 className="font-display text-display-md">{isMessage ? NO_MESSAGE : "There’s nothing here for you"}</h1>
    <p className="text-base text-ink-2">
      {isMessage ? NO_MESSAGE_WHY : "The club or channel may be gone, or you’re not in it."} If someone sent you here,
      ask them.
    </p>
    <a {...linkTo(base)} className="focus-ring rounded-xs py-2 text-base underline underline-offset-4">
      Go to your clubs
    </a>
  </div>
);

type ClubViewProps = Pick<Props, "source" | "base" | "account"> & {
  place: Place;
  people: Person[];
  badges: ReadonlyMap<string, Badge>;
  isQuiet: boolean;
  moved: ReadonlyMap<string, number>;
  unreadOnly: boolean;
  onUnreadOnly: (on: boolean) => void;
  onJump: () => void;
  /** The message to open in the conversation, and which visit to one this is. */
  messageId: string | undefined;
  visit: number;
  /** They left this club or channel, or deleted it. `left` is what comes after `base`. */
  onLeave: (left: string, clubId?: string) => void;
};

const CLUB_NAME = "truncate font-display text-display-md text-on-club";

function ClubView(props: ClubViewProps) {
  const { source, place, people, base, account, badges, isQuiet, moved, unreadOnly, onUnreadOnly, onJump, onLeave } =
    props;
  const { messageId, visit } = props;
  const { club, channel, direct, threadId, isListOnPhone } = place;
  const threads = useUnreadThreads(source);
  const [card, setCard] = useState<string | null>(null);
  /** Whoever they have just written to for the first time, to go on writing in the conversation that starts. */
  const [writingTo, setWritingTo] = useState<string | null>(null);
  /** What they haven't sent yet. The conversation can start at any moment, also because the other one writes first. */
  const [unsent, setUnsent] = useState<{ to: string; draft: Draft } | null>(null);
  // Someone who left this club is a former member here, even if they are in another one of the viewer's clubs.
  const byId = useMemo(() => {
    const here = new Set([...club.memberIds, source.viewerId]);
    return new Map(people.filter(({ id }) => here.has(id)).map((person) => [person.id, person]));
  }, [people, club, source]);
  const clubHref = `${base}/${club.id}`;
  const currentId = channel?.id ?? direct?.id;
  const openPerson = (personId: string) => openChannel(`@${encodeURIComponent(personId)}`);
  const shown = card === null ? undefined : byId.get(card);
  const newTo = direct && !direct.id ? byId.get(direct.personId!) : undefined;
  // Only for the conversation that takes this one's place, not for a later visit.
  if (unsent && direct?.personId !== unsent.to) setUnsent(null);
  const isWritingTo = direct?.personId && (direct.personId === writingTo || unsent?.draft.text);
  const { isListOpen, openList, closeList, main, list, listHandlers } = useListOverlay();
  const channels = sortChannels(club.channels.filter(isOpen)).filter(
    ({ id }) => !unreadOnly || badges.has(id) || id === currentId,
  );
  const all = sumBadges(club, badges);
  const hasUnread = all.isBold || isLit(all);
  const elsewhere = {
    unreadElsewhere: sumBadges(club, badges, currentId),
    onBack: () => window.history.pushState(null, "", clubHref),
    onPerson: setCard,
    onList: openList,
    isListOpen,
    onSearch: onJump,
  };
  const openChannel = (channelId: string) => window.history.pushState(null, "", `${clubHref}/${channelId}`);

  return (
    <main ref={main} className="relative flex min-h-0 min-w-0 flex-1">
      {isListOpen && (
        // Escape does the same by keyboard.
        <div onClick={closeList} className="absolute inset-0 z-10 hidden bg-shell/40 tablet:block desktop:hidden" />
      )}
      <div
        className={`${isListOnPhone ? "flex" : "hidden"} min-h-0 w-full flex-col tablet:w-auto tablet:flex-row desktop:static desktop:flex desktop:shadow-none ${
          isListOpen
            ? "tablet:absolute tablet:inset-y-0 tablet:left-0 tablet:z-20 tablet:flex tablet:shadow-lg"
            : currentId || newTo
              ? "tablet:hidden"
              : "tablet:flex"
        }`}
      >
        <nav
          ref={list}
          {...listHandlers}
          data-club={club.colorPair}
          aria-label={`${club.name} channels`}
          className="relative flex min-h-0 flex-1 flex-col gap-6 overflow-y-auto bg-club p-4 text-on-club-muted [--focus-color:var(--accent)] tablet:w-68 tablet:flex-none"
        >
          <div className="flex items-center gap-3">
            <span className="grid size-10 shrink-0 place-items-center rounded-md bg-accent text-club">
              <Crest name={club.crest} size={22} />
            </span>
            <div className="min-w-0">
              {/* On a phone the list is a screen of its own, so it needs the page's main heading. */}
              {isListOnPhone && <h1 className={`${CLUB_NAME} tablet:hidden`}>{club.name}</h1>}
              <h2 className={`${CLUB_NAME} ${isListOnPhone ? "hidden tablet:block" : ""}`}>{club.name}</h2>
              <ClubMembers
                key={club.id}
                source={source}
                club={club}
                people={byId}
                onGone={() => onLeave(club.id, source.clubs.getHome().clubs[0]?.id)}
                onPerson={setCard}
              />
            </div>
          </div>
          <ClubActions key={club.id} club={club} clubs={source.clubs} />
          <div className="flex gap-2">
            <button
              type="button"
              onClick={onJump}
              aria-keyshortcuts="Control+K Meta+K"
              title="Ctrl+K or ⌘K"
              className="focus-ring flex min-h-11 min-w-0 flex-1 items-center gap-2 rounded-sm bg-club-deep px-2.5 text-sm tablet:min-h-9"
            >
              <Search aria-hidden size={16} strokeWidth={1.75} />
              Jump to…
            </button>
            <button
              type="button"
              aria-pressed={unreadOnly}
              onClick={() => onUnreadOnly(!unreadOnly)}
              className={`focus-ring flex min-h-11 items-center gap-1.5 rounded-sm px-3 text-sm-strong tablet:min-h-9 ${
                unreadOnly ? "bg-on-club text-club" : "bg-club-active text-on-club"
              }`}
            >
              {unreadOnly && <Check aria-hidden size={16} strokeWidth={2} />}
              Unread
            </button>
          </div>
          {unreadOnly && !hasUnread && <p className="px-2.5 text-sm">You’re all caught up in this club.</p>}
          <div>
            <div className="flex items-center justify-between pb-2 pl-2.5">
              <h2 className="font-display text-display-2xs uppercase">Channels</h2>
              <NewChannel key={club.id} clubId={club.id} clubs={source.clubs} onCreated={openChannel} />
            </div>
            <ul className="flex flex-col gap-1 tablet:gap-0.5">
              {channels.map((item) => (
                <li key={item.id}>
                  <ChannelLink
                    channel={item}
                    href={`${clubHref}/${item.id}`}
                    current={item.id === channel?.id}
                    badge={badges.get(item.id)}
                    level={levelIn(club, item)}
                    {...{ threads, isQuiet }}
                  />
                </li>
              ))}
            </ul>
          </div>
          <DirectMessages
            key={`${club.id}-direct`}
            {...{ club, clubHref, currentId, badges, moved, unreadOnly }}
            viewerId={source.viewerId}
            people={byId}
            onMessage={openPerson}
          />
          {!unreadOnly && (
            <OtherChannels key={`${club.id}-others`} source={source} channels={club.unjoined} onJoined={openChannel} />
          )}
          {account && <div className="mt-auto">{account}</div>}
        </nav>
      </div>
      <div
        data-club={club.colorPair}
        inert={isListOpen}
        className={`${isListOnPhone ? "hidden" : "flex"} min-h-0 min-w-0 flex-1 tablet:flex`}
      >
        {newTo ? (
          <NewDirect
            key={newTo.id}
            {...{ source, club, ...elsewhere }}
            person={newTo}
            people={byId}
            onSend={() => setWritingTo(newTo.id)}
            onDraft={(draft) => setUnsent({ to: newTo.id, draft })}
          />
        ) : currentId ? (
          <Conversation
            key={currentId}
            {...{ source, club, channel, ...elsewhere }}
            direct={direct?.id ? direct : undefined}
            people={byId}
            autoFocus={Boolean(isWritingTo)}
            initial={unsent?.draft}
            {...{ threadId, messageId, visit }}
            onThread={(id) => openChannel(id === null ? currentId : `${currentId}/${encodeURIComponent(id)}`)}
            onGone={() => onLeave(`${club.id}/${currentId}`, club.id)}
          />
        ) : (
          <p className="p-8 text-base text-ink-2">You’re not in any of this club’s channels yet.</p>
        )}
      </div>
      {shown && (
        <PersonCard
          key={shown.id}
          source={source}
          person={shown}
          club={club}
          isViewer={shown.id === source.viewerId}
          onMessage={() => openPerson(shown.id)}
          onClose={() => setCard(null)}
        />
      )}
    </main>
  );
}

function ChannelLink({ channel, href, current, badge, level, threads, isQuiet }: ChannelLinkProps) {
  // From tablets up, the open channel is on screen next to this and says for itself what's new. Its threads may be far up.
  const inThreads = current ? threadBadge(threads, channel.id, { level, isQuiet }) : undefined;
  return (
    <a
      {...linkTo(href)}
      aria-current={current ? "page" : undefined}
      className={`focus-ring flex min-h-11 items-center gap-2 rounded-sm px-2.5 tablet:min-h-8 ${
        current
          ? "bg-club-active text-sm-strong text-on-club"
          : badge?.isBold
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
      {level === "muted" && <MutedMark />}
      {badge && <UnreadBadge badge={badge} className={current ? "tablet:hidden" : ""} />}
      {inThreads && <UnreadBadge badge={inThreads} className="hidden tablet:block" />}
    </a>
  );
}

type ChannelLinkProps = {
  channel: OpenChannel;
  href: string;
  current: boolean;
  badge: Badge | undefined;
  level: Level;
  threads: ReadonlyMap<string, ThreadCounts>;
  isQuiet: boolean;
};
