import { CalendarClock, CalendarX2, MessagesSquare } from "lucide-react";
import { type Badge, isLit, type Tally } from "@/lib/domain/badge";
import { countLabel } from "@/lib/domain/chat";

const PILL = "inline-grid h-5 min-w-6 place-items-center rounded-full px-1.5 text-xs-strong";

/** What is addressed to them: mentions with an "@", and with direct messages among them just the number. */
export const loudLabel = ({ mentions, direct = 0 }: Tally): string | null =>
  mentions + direct === 0 ? null : `${direct === 0 ? "@" : ""}${countLabel(mentions + direct)}`;

/**
 * What is addressed to them is filled and an ordinary count only outlined, so color isn't the only difference. Replies
 * in their threads have a count of their own, with an icon, and a changed meet-up has only an icon.
 */
export function CountBadge(tally: Tally) {
  const loud = loudLabel(tally);
  return (
    <span className="flex shrink-0 items-center gap-1">
      {loud && <span className={`${PILL} bg-accent text-on-accent`}>{loud}</span>}
      {tally.count > (tally.direct ?? 0) && (
        <span className={`${PILL} text-on-club ring-1 ring-on-club-muted ring-inset`}>{countLabel(tally.count)}</span>
      )}
      {tally.replies !== undefined && tally.replies > 0 && (
        <span className="flex h-5 items-center gap-1 text-xs-strong text-on-club">
          <MessagesSquare size={14} strokeWidth={1.75} />
          {countLabel(tally.replies)}
        </span>
      )}
      {tally.news && (
        <span className="text-on-club">
          {tally.news === "canceled" ? (
            <CalendarX2 size={16} strokeWidth={1.75} />
          ) : (
            <CalendarClock size={16} strokeWidth={1.75} />
          )}
        </span>
      )}
    </span>
  );
}

/** "3 unread", "3 unread, 1 mentions you", "3 unread, 2 in direct messages", "3 unread, 2 unread replies in threads". */
export const countText = ({ count, mentions, direct = 0, replies = 0, news, isBold }: Tally & Partial<Badge>): string =>
  [
    // What bold says to those who see it.
    isBold && count + replies === 0 && "unread",
    count > 0 && `${countLabel(count)} unread`,
    replies > 0 && `${countLabel(replies)} unread ${replies === 1 ? "reply" : "replies"} in threads`,
    mentions > 0 && `${countLabel(mentions)} ${mentions === 1 ? "mentions" : "mention"} you`,
    direct > 0 && direct < count && `${countLabel(direct)} in direct messages`,
    news && `a meet-up you’re going to ${news === "canceled" ? "is canceled" : "has changed"}`,
  ]
    .filter(Boolean)
    .join(", ");

/** At the end of a row in the channel list. */
export const UnreadBadge = ({ badge, className }: { badge: Badge; className: string }) => (
  <span className={`ml-auto ${className}`}>
    {isLit(badge) && (
      <span aria-hidden>
        <CountBadge {...badge} />
      </span>
    )}
    <span className="sr-only">, {countText(badge)}</span>
  </span>
);
