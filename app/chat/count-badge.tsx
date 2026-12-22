import { type Club, countLabel } from "@/lib/domain/chat";
import type { Counts } from "@/lib/source/unread";

/** `direct` is the part of the count that is in direct messages. Those are as loud as a mention. */
export type Tally = Counts & { direct?: number };

const PILL = "inline-grid h-5 min-w-6 place-items-center rounded-full px-1.5 text-xs-strong";

/** What is addressed to them: mentions with an "@", and with direct messages among them just the number. */
export const loudLabel = ({ mentions, direct = 0 }: Tally): string | null =>
  mentions + direct === 0 ? null : `${direct === 0 ? "@" : ""}${countLabel(mentions + direct)}`;

/** What is addressed to them is filled and an ordinary count only outlined, so color isn't the only difference. */
export function CountBadge(tally: Tally) {
  const loud = loudLabel(tally);
  return (
    <span className="flex shrink-0 items-center gap-1">
      {loud && <span className={`${PILL} bg-accent text-on-accent`}>{loud}</span>}
      {tally.count > (tally.direct ?? 0) && (
        <span className={`${PILL} text-on-club ring-1 ring-on-club-muted ring-inset`}>{countLabel(tally.count)}</span>
      )}
    </span>
  );
}

/** "3 unread", "3 unread, 1 mentions you", "3 unread, 2 in direct messages". */
export const countText = ({ count, mentions, direct = 0 }: Tally): string =>
  [
    `${countLabel(count)} unread`,
    mentions > 0 && `${countLabel(mentions)} ${mentions === 1 ? "mentions" : "mention"} you`,
    direct > 0 && direct < count && `${countLabel(direct)} in direct messages`,
  ]
    .filter(Boolean)
    .join(", ");

/** What is unread in a direct message. A mention in there says nothing more. */
export const directTally = ({ count }: Counts): Tally => ({ count, mentions: 0, direct: count });

/** What is unread in a club, leaving out the conversation on screen. */
export function sumCounts(club: Club, unread: ReadonlyMap<string, Counts>, exceptId?: string): Tally {
  const of = (id: string) => (id === exceptId ? undefined : unread.get(id));
  const tallies = [
    ...club.channels.map(({ id }) => of(id)),
    ...club.directMessages.map(({ id }) => {
      const counts = of(id);
      return counts && directTally(counts);
    }),
  ];
  const sum = { count: 0, mentions: 0, direct: 0 };
  for (const tally of tallies as (Tally | undefined)[]) {
    sum.count += tally?.count ?? 0;
    sum.mentions += tally?.mentions ?? 0;
    sum.direct += tally?.direct ?? 0;
  }
  return sum;
}
