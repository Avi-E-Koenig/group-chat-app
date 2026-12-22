import { Plus } from "lucide-react";
import { type Club, countLabel } from "@/lib/domain/chat";
import type { Counts } from "@/lib/source/unread";
import { countText } from "./count-badge";
import { Crest } from "./crest";
import { linkTo, NEW } from "./place";

type Props = {
  clubs: Club[];
  currentId: string | undefined;
  base: string;
  unread: ReadonlyMap<string, Counts>;
  className: string;
};

/** A column of crests, and on phones a row above the channel list. */
export function ClubSwitcher({ clubs, currentId, base, unread, className }: Props) {
  return (
    <nav
      aria-label="Clubs"
      className={`${className} shrink-0 overflow-auto bg-shell p-2.5 text-shell-text [--focus-color:white]`}
    >
      <ul className="flex gap-2.5 tablet:flex-col">
        {clubs.map((club) => {
          const counts = sumCounts(club, unread);
          const current = club.id === currentId;
          return (
            <li key={club.id} data-club={club.colorPair} className="relative shrink-0">
              {current && (
                <span
                  aria-hidden
                  className="absolute inset-x-2 -bottom-2.5 h-1 rounded-xs bg-white tablet:inset-x-auto tablet:inset-y-2 tablet:-left-2.5 tablet:h-auto tablet:w-1"
                />
              )}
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
                  {counts.count > 0 && `, ${countText(counts)}`}
                </span>
              </a>
              {counts.mentions > 0 ? (
                <span
                  aria-hidden
                  className="pointer-events-none absolute -top-1.5 -right-1.5 grid h-5 min-w-6 place-items-center rounded-full bg-accent px-1 text-xs-strong text-on-accent ring-2 ring-shell"
                >
                  @{countLabel(counts.mentions)}
                </span>
              ) : (
                counts.count > 0 && (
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

/** What is unread in a club, leaving out the channel on screen. */
export function sumCounts(club: Club, unread: ReadonlyMap<string, Counts>, exceptId?: string): Counts {
  const sum = { count: 0, mentions: 0 };
  for (const { id } of club.channels) {
    const counts = id === exceptId ? undefined : unread.get(id);
    sum.count += counts?.count ?? 0;
    sum.mentions += counts?.mentions ?? 0;
  }
  return sum;
}
