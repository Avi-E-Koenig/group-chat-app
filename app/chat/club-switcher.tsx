import { Inbox, Plus } from "lucide-react";
import type { ReactNode } from "react";
import { Mark } from "@/app/ui/mark";
import { type Badge, isLit, sumBadges } from "@/lib/domain/badge";
import { type Club, countLabel } from "@/lib/domain/chat";
import { lookAt, nextMeetup } from "@/lib/domain/meetup";
import { countText, loudLabel } from "./count-badge";
import { Crest } from "./crest";
import { ACTIVITY, linkTo, NEW } from "./place";
import { useNow, viewerZone } from "./use-now";

type Props = {
  clubs: Club[];
  currentId: string | undefined;
  base: string;
  badges: ReadonlyMap<string, Badge>;
  /** What is new in Activity. */
  news: number;
  isActivity: boolean;
  className: string;
};

/** A column of crests, and on phones a row above the channel list. */
export function ClubSwitcher({ clubs, currentId, base, badges, news, isActivity, className }: Props) {
  const now = useNow((now) => {
    const looks = clubs.flatMap((club) => nextMeetup(club, now) ?? []).map((next) => lookAt(next, now, viewerZone()));
    return Math.min(...looks.map(({ lookAgainAt }) => lookAgainAt ?? Infinity));
  });
  return (
    <nav
      aria-label="Clubs"
      className={`${className} shrink-0 overflow-auto bg-shell p-2.5 text-shell-text [--focus-color:white]`}
    >
      {/* On phones the row has no room for it: the last tile would no longer fit. */}
      <Mark size={34} label="Usuals" className="mx-auto mb-3 hidden tablet:block" />
      <ul className="flex gap-2.5 tablet:flex-col">
        <li data-club="neutral" className="relative shrink-0">
          {isActivity && <CurrentBar />}
          <a
            {...linkTo(`${base}/${ACTIVITY}`)}
            aria-current={isActivity ? "page" : undefined}
            title="Activity"
            className="focus-ring grid size-11 place-items-center rounded-md bg-shell-line text-shell-text"
          >
            <Inbox aria-hidden size={22} strokeWidth={1.75} />
            <span className="sr-only">Activity{news > 0 && `, ${countLabel(news)} new`}</span>
          </a>
          {news > 0 && <LoudBadge>{countLabel(news)}</LoudBadge>}
        </li>
        {clubs.map((club) => {
          const badge = sumBadges(club, badges);
          const current = club.id === currentId;
          const meetup = now === null ? undefined : nextMeetup(club, now);
          const look = meetup && lookAt(meetup, now!, viewerZone());
          return (
            <li key={club.id} data-club={club.colorPair} className="relative shrink-0">
              {current && <CurrentBar />}
              <a
                {...linkTo(`${base}/${club.id}`)}
                aria-current={current ? "true" : undefined}
                title={club.name}
                className={`focus-ring grid size-11 place-items-center rounded-md bg-club text-accent ${
                  current ? "ring-2 ring-accent" : ""
                }`}
              >
                <Crest name={club.crest} size={22} />
                <span className="sr-only">
                  {club.name}
                  {isLit(badge) && `, ${countText(badge)}`}
                  {look && `. Next meet-up: ${look.day} ${look.state === "today" ? "" : look.date} ${look.time}`}
                </span>
              </a>
              {look && (
                <span
                  aria-hidden
                  className="block w-11 pt-1.5 text-center font-display text-display-2xs leading-[1.2] tracking-normal uppercase tablet:-mx-1.5 tablet:w-14"
                >
                  {look.day} <br />
                  {look.state === "today" || look.day === "Tomorrow" ? look.time : look.date}
                </span>
              )}
              {loudLabel(badge) ? (
                <LoudBadge>{loudLabel(badge)}</LoudBadge>
              ) : (
                isLit(badge) && (
                  <span
                    aria-hidden
                    className="pointer-events-none absolute -top-1 -right-1 size-3 rounded-full bg-white ring-2 ring-shell"
                  />
                )
              )}
            </li>
          );
        })}
        <li className="shrink-0">
          <a
            {...linkTo(`${base}/${NEW}`)}
            aria-label="Start or join a club"
            title="Start or join a club"
            className="focus-ring grid size-11 place-items-center rounded-md border-2 border-dashed border-shell-line text-shell-text"
          >
            <Plus aria-hidden size={22} strokeWidth={1.75} />
          </a>
        </li>
      </ul>
    </nav>
  );
}

const CurrentBar = () => (
  <span
    aria-hidden
    className="absolute inset-x-2 -bottom-2.5 h-1 rounded-xs bg-white tablet:inset-x-auto tablet:inset-y-2 tablet:-left-2.5 tablet:h-auto tablet:w-1"
  />
);

const LoudBadge = ({ children }: { children: ReactNode }) => (
  <span
    aria-hidden
    className="pointer-events-none absolute -top-1.5 -right-1.5 grid h-5 min-w-6 place-items-center rounded-full bg-accent px-1 text-xs-strong text-on-accent ring-2 ring-shell"
  >
    {children}
  </span>
);
